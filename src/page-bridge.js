(() => {
  'use strict';

  const EVENT_POSTS = 'x-writer:posts-captured';
  const EVENT_CREATED = 'x-writer:tweet-created';
  const EVENT_ERROR = 'x-writer:tweet-error';

  const CREATE_TWEET_RE = /\/Create(Note|Scheduled)?Tweet(\?|$)/;
  const USER_TWEETS_RE = /\/UserTweets(\?|$)/;

  function extractTweetFromResult(result) {
    if (!result || typeof result !== 'object') return null;
    const tweet = result.tweet || result;
    const legacy = tweet.legacy;
    if (!legacy || !legacy.full_text) return null;

    // Exclude retweets of other users when collecting the user's own posts
    if (legacy.retweeted_status_result) return null;

    const noteText =
      tweet.note_tweet?.note_tweet_results?.result?.text || null;
    const text = String(noteText || legacy.full_text || '').trim();
    if (!text) return null;

    const userLegacy =
      tweet.core?.user_results?.result?.legacy ||
      tweet.core?.user_results?.result?.core ||
      null;
    const rawHandle =
      userLegacy?.screen_name ||
      tweet.core?.user_results?.result?.core?.screen_name ||
      null;
    const screenName =
      typeof rawHandle === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(rawHandle)
        ? rawHandle
        : null;

    const rawId = tweet.rest_id || legacy.id_str || null;
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : null;
    if (!id || !/^\d+$/.test(id)) return null;

    return {
      id,
      text,
      createdAt: typeof legacy.created_at === 'string' ? legacy.created_at : new Date().toISOString(),
      screenName,
      url: screenName ? `https://x.com/${screenName}/status/${id}` : `https://x.com/i/status/${id}`
    };
  }

  function collectTweetsFromTimeline(payload) {
    const collected = [];
    const seen = new Set();

    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > 14) return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1);
        return;
      }
      if (node.tweet_results && node.tweet_results.result) {
        const parsed = extractTweetFromResult(node.tweet_results.result);
        if (parsed && !seen.has(parsed.id)) {
          seen.add(parsed.id);
          collected.push(parsed);
        }
      }
      for (const key of Object.keys(node)) {
        if (key === 'quoted_status_result' || key === 'retweeted_status_result') {
          continue;
        }
        walk(node[key], depth + 1);
      }
    }

    walk(payload, 0);
    return collected;
  }

  function dispatchBridgeEvent(type, detail) {
    try {
      window.dispatchEvent(new CustomEvent(type, { detail }));
    } catch {
      // Ignore cross-context errors
    }
  }

  function extractGraphQLError(json) {
    if (!Array.isArray(json?.errors) || json.errors.length === 0) return null;
    const first = json.errors[0];
    return typeof first?.message === 'string' && first.message.trim()
      ? first.message.trim()
      : 'X rejected this post.';
  }

  function inspectGraphQLResponse(url, text, status) {
    if (!url) return;

    if (CREATE_TWEET_RE.test(url)) {
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }

      if (status < 200 || status >= 300) {
        dispatchBridgeEvent(EVENT_ERROR, {
          message: extractGraphQLError(json) || `X returned status ${status}.`
        });
        return;
      }

      const errorMsg = extractGraphQLError(json);
      if (errorMsg) {
        dispatchBridgeEvent(EVENT_ERROR, { message: errorMsg });
        return;
      }

      const scheduledId = json?.data?.tweet?.rest_id || json?.data?.tweet?.id;
      if (url.includes('/CreateScheduledTweet') && scheduledId) {
        dispatchBridgeEvent(EVENT_CREATED, {
          id: String(scheduledId),
          scheduled: true,
          text: '',
          createdAt: new Date().toISOString(),
          screenName: null,
          url: 'https://x.com/compose/post/unsent/scheduled'
        });
        return;
      }

      const result =
        json?.data?.create_tweet?.tweet_results?.result ||
        json?.data?.notetweet_create?.tweet_results?.result;
      const parsed = extractTweetFromResult(result);
      if (parsed) {
        dispatchBridgeEvent(EVENT_CREATED, parsed);
      } else {
        dispatchBridgeEvent(EVENT_ERROR, {
          message: 'X did not return a confirmed post.'
        });
      }
      return;
    }

    if (USER_TWEETS_RE.test(url) && status >= 200 && status < 300 && text) {
      try {
        const json = JSON.parse(text);
        const tweets = collectTweetsFromTimeline(json);
        if (tweets.length > 0) {
          dispatchBridgeEvent(EVENT_POSTS, { tweets });
        }
      } catch {
        // Ignore malformed payloads
      }
    }
  }

  function isWatchedUrl(url) {
    return Boolean(url && (CREATE_TWEET_RE.test(url) || USER_TWEETS_RE.test(url)));
  }

  // Passive fetch observer on X's own GraphQL traffic
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function (...args) {
      const request = args[0];
      const url = typeof request === 'string' ? request : request?.url || '';
      const promise = originalFetch.apply(this, args);
      if (isWatchedUrl(url)) {
        promise
          .then((response) => {
            if (!response) return;
            const status = response.status || 0;
            response
              .clone()
              .text()
              .then((body) => inspectGraphQLResponse(url, body, status))
              .catch(() => {
                if (CREATE_TWEET_RE.test(url)) {
                  dispatchBridgeEvent(EVENT_ERROR, { message: 'Could not read X response.' });
                }
              });
          })
          .catch(() => {
            if (CREATE_TWEET_RE.test(url)) {
              dispatchBridgeEvent(EVENT_ERROR, { message: 'Network error while posting to X.' });
            }
          });
      }
      return promise;
    };
  }

  // Passive XHR observer fallback
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__xWriterUrl = typeof url === 'string' ? url : '';
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const url = this.__xWriterUrl || '';
    if (isWatchedUrl(url)) {
      this.addEventListener('load', () => {
        inspectGraphQLResponse(
          url,
          typeof this.responseText === 'string' ? this.responseText : '',
          this.status
        );
      });
      this.addEventListener('error', () => {
        if (CREATE_TWEET_RE.test(url)) {
          dispatchBridgeEvent(EVENT_ERROR, { message: 'Network error while posting to X.' });
        }
      });
    }
    return originalSend.apply(this, args);
  };
})();
