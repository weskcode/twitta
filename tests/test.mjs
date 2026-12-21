import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

function runScriptInSandbox(relPath, sandbox) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: relPath });
}

// 1. Validate manifest.json, MV3 constraints, and referenced files
{
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.minimum_chrome_version, '111');
  assert.ok(manifest.permissions.includes('storage'));
  assert.equal(manifest.host_permissions, undefined, 'host_permissions should not be declared');

  const requiredFiles = [
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing file referenced in manifest: ${rel}`);
  }

  for (const wp of ['rainy-midnight.jpg', 'sunlit-study.jpg', 'rainy-veranda.jpg']) {
    const stat = fs.statSync(path.join(ROOT, 'assets/wallpapers', wp));
    assert.ok(stat.size > 50_000, `Wallpaper too small: ${wp}`);
  }
}

// 2. Test storage.js: fail-closed handle filter, longer-text preservation, URL sanitization, and custom wallpaper key
{
  const store = new Map();
  const windowObj = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  runScriptInSandbox('src/storage.js', { window: windowObj, URL, console });
  const storage = windowObj.XWriterStorage;
  assert.ok(storage);

  // Fail closed when ownHandle is missing
  const rejectedWithoutHandle = storage.mergePosts(
    [],
    [{ id: '101', text: 'stranger tweet', createdAt: '2026-12-20T12:00:00Z', screenName: 'other' }],
    null
  );
  assert.equal(rejectedWithoutHandle.length, 0, 'Must not capture tweets when ownHandle is unknown');

  // Filter out other users and preserve longer NoteTweet text over truncated DOM text
  const merged = storage.mergePosts(
    [
      {
        id: '100',
        text: 'This is the full long-form note tweet text that must not be truncated',
        createdAt: '2026-12-10T10:00:00Z',
        screenName: 'alex'
      }
    ],
    [
      { id: '102', text: 'newest post', createdAt: '2026-12-20T12:00:00Z', screenName: 'alex' },
      { id: '101', text: 'someone else', createdAt: '2026-12-21T12:00:00Z', screenName: 'other' },
      { id: '100', text: 'Truncated...', createdAt: '2026-12-10T10:00:00Z', screenName: 'alex' }
    ],
    'alex'
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, '102');
  assert.equal(
    merged[1].text,
    'This is the full long-form note tweet text that must not be truncated',
    'Longer existing text must not be overwritten by truncated scrape'
  );

  // URL sanitization rejects non-X domains
  assert.equal(storage.sanitizeXPostUrl('https://evil.example/phish', null, null), null);
  assert.equal(
    storage.sanitizeXPostUrl('https://evil.example/phish', 'alex', '12345'),
    'https://x.com/alex/status/12345'
  );

  // Custom wallpaper stored in separate key and validated
  await assert.rejects(() => storage.saveCustomWallpaper('javascript:alert(1)'));
  await storage.saveCustomWallpaper('data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(await storage.loadCustomWallpaper(), 'data:image/jpeg;base64,/9j/4AAQ');

  // updateState atomic patch
  await storage.saveState({ ...storage.DEFAULT_STATE, drafts: [{ id: 'd1', text: 'keep me' }] });
  const updated = await storage.updateState((prev) => ({ ...prev, mode: 'standard' }));
  assert.equal(updated.mode, 'standard');
  assert.equal(updated.drafts.length, 1);
}

// 3. Test page-bridge.js: CreateTweet success + GraphQL error + CreateScheduledTweet + UserTweets vs UserTweetsAndReplies
{
  const dispatched = [];
  class FakeCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  function FakeXHR() {}
  FakeXHR.prototype.open = function () {};
  FakeXHR.prototype.send = function () {};

  const payloads = {
    createOk: {
      status: 200,
      body: JSON.stringify({
        data: {
          create_tweet: {
            tweet_results: {
              result: {
                rest_id: '2001',
                core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                legacy: { full_text: 'Hello from Writer', created_at: '2026-12-21T01:00:00Z' }
              }
            }
          }
        }
      })
    },
    createErr: {
      status: 200,
      body: JSON.stringify({
        errors: [{ message: 'Status is a duplicate.' }]
      })
    },
    createScheduled: {
      status: 200,
      body: JSON.stringify({
        data: { tweet: { rest_id: '9999' } }
      })
    },
    createNoteTweet: {
      status: 200,
      body: JSON.stringify({
        data: {
          notetweet_create: {
            tweet_results: {
              result: {
                rest_id: '2004',
                core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                note_tweet: { note_tweet_results: { result: { text: 'Long form Premium post' } } },
                legacy: { full_text: 'Long form...', created_at: '2026-12-21T02:00:00Z' }
              }
            }
          }
        }
      })
    },
    userTweets: {
      status: 200,
      body: JSON.stringify({
        data: {
          user: {
            result: {
              timeline_v2: {
                timeline: {
                  instructions: [
                    {
                      entries: [
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  rest_id: '2002',
                                  core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                                  note_tweet: { note_tweet_results: { result: { text: 'Full long-form note tweet text' } } },
                                  legacy: { full_text: 'Truncated...', created_at: '2026-12-20T01:00:00Z' }
                                }
                              }
                            }
                          }
                        },
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  rest_id: '2003',
                                  core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                                  legacy: {
                                    full_text: 'RT @someone: ignore me',
                                    retweeted_status_result: { result: {} }
                                  }
                                }
                              }
                            }
                          }
                        }
                      ]
                    }
                  ]
                }
              }
            }
          }
        }
      })
    }
  };

  let createCall = 0;
  const windowObj = {
    fetch: async (url) => {
      let chosen = { status: 200, body: '{}' };
      if (url.includes('/CreateScheduledTweet')) chosen = payloads.createScheduled;
      else if (url.includes('/CreateNoteTweet')) chosen = payloads.createNoteTweet;
      else if (url.includes('/CreateTweet')) chosen = createCall++ === 0 ? payloads.createOk : payloads.createErr;
      else if (url.includes('/UserTweets')) chosen = payloads.userTweets;

      return {
        ok: chosen.status >= 200 && chosen.status < 300,
        status: chosen.status,
        clone() {
          return { async text() { return chosen.body; } };
        }
      };
    },
    dispatchEvent: (ev) => dispatched.push(ev)
  };

  runScriptInSandbox('src/page-bridge.js', {
    window: windowObj,
    CustomEvent: FakeCustomEvent,
    XMLHttpRequest: FakeXHR,
    console
  });

  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateNoteTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateScheduledTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/UserTweetsAndReplies?variables={}');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/UserTweets?variables={}');
  await new Promise((r) => setTimeout(r, 30));

  const createdEvents = dispatched.filter((e) => e.type === 'x-writer:tweet-created');
  const errorEvents = dispatched.filter((e) => e.type === 'x-writer:tweet-error');
  const postsEvents = dispatched.filter((e) => e.type === 'x-writer:posts-captured');

  assert.equal(createdEvents.length, 3, 'Should capture CreateTweet, CreateNoteTweet, and CreateScheduledTweet');
  assert.equal(createdEvents[0].detail.id, '2001');
  assert.equal(createdEvents[1].detail.id, '2004');
  assert.equal(createdEvents[1].detail.text, 'Long form Premium post');
  assert.equal(createdEvents[2].detail.scheduled, true);

  assert.equal(errorEvents.length, 1, 'Should dispatch error on GraphQL errors array');
  assert.equal(errorEvents[0].detail.message, 'Status is a duplicate.');

  assert.equal(postsEvents.length, 1, 'Should ignore UserTweetsAndReplies and capture UserTweets');
  assert.equal(postsEvents[0].detail.tweets.length, 1);
  assert.equal(postsEvents[0].detail.tweets[0].text, 'Full long-form note tweet text');
}

// 4. Test x-bridge.js: route helpers, logged-out `/` detection, Draft.js newline normalization
{
  let hasHomeLink = false;
  const windowObj = {
    location: { hostname: 'x.com', pathname: '/' },
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  runScriptInSandbox('src/x-bridge.js', {
    window: windowObj,
    document: {
      querySelector: (sel) => (hasHomeLink && sel.includes('AppTabBar_Home_Link') ? {} : null),
      querySelectorAll: () => [],
      documentElement: { classList: { add: () => {}, remove: () => {} } }
    },
    console
  });
  const bridge = windowObj.XWriterBridge;

  assert.equal(bridge.isOnXHost(), true);
  assert.equal(bridge.isHomePath('/home'), true);
  assert.equal(bridge.isLoggedInOnX(), false, 'Logged-out / must not be treated as logged in');

  hasHomeLink = true;
  assert.equal(bridge.isLoggedInOnX(), true, 'Logged-in / with AppTabBar_Home_Link is logged in');

  // Newline normalization prevents false mismatches with Draft.js doubled newlines
  assert.equal(
    bridge.normalizeComposerText('Line one\n\nLine two\r\n\r\nLine three'),
    bridge.normalizeComposerText('Line one\nLine two\nLine three')
  );
}

// 5. Syntax-check every JS file
for (const rel of ['src/page-bridge.js', 'src/storage.js', 'src/media-store.js', 'src/x-bridge.js', 'src/icons.js', 'src/ambient.js', 'src/ui.js', 'src/content.js', 'popup/popup.js']) {
  const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  new vm.Script(code, { filename: rel });
}

console.log('ALL TESTS PASSED (5 suites)');
