// Local transport hooks. Observe original requests and select manifest choices only.
(() => {
  'use strict';
  const {
    getConfig, setRepresentations, classifyMediaRequest, createRecoveryController,
    analyzeUrl, parseManifest, publishQualities
  } = window.__PMR_QUALITY_MODULES__;

  function initNetworkHooks(configured) {
    const originalFetch = window.fetch;
    const originalOpen = XMLHttpRequest.prototype.open;
    const descriptors = Object.fromEntries(['response', 'responseText', 'responseXML'].map(key =>
      [key, Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, key)]));
    const xhrStates = new WeakMap();
    const observedXhrs = new WeakSet();
    let observationSequence = 0;
    let pageStart = 0;
    let latestMaster = 0;
    let pagePath = location.pathname;
    const recovery = createRecoveryController();

    window.navigation?.addEventListener('currententrychange', () => {
      if (pagePath === location.pathname) return;
      pagePath = location.pathname;
      pageStart = ++observationSequence;
      setRepresentations([], null);
      recovery.reset();
      window.postMessage({ type: 'PMR_QUALITY_STREAM_RESET', payload: { observationSequence: pageStart } }, location.origin);
    });

    function manifestResponse(request, contentType) {
      return !request.excluded &&
        (request.kind === 'manifest' || /dash\+xml|mpegurl/i.test(contentType || ''));
    }

    function selectManifest(text, url, config, sequence) {
      if (sequence < pageStart) return { changed: false, selection: false };
      return parseManifest(text, url, config, sequence);
    }

    function reportPolicy(result, config, url, sequence) {
      // Overlapping requests each need their own selection, but only the latest owns the popup.
      if (!result.selection || sequence < pageStart || sequence < latestMaster) return;
      if (result.qualities) {
        latestMaster = sequence;
        publishQualities(result.qualities, url, sequence);
        if (result.changed) recovery.markApplied(config, sequence);
      }
      window.postMessage({
        type: 'PMR_QUALITY_POLICY_DATA', payload: { ...result.policy, changed: result.changed, config }
      }, location.origin);
    }

    function preserveResponseMetadata(response, original) {
      for (const key of ['url', 'redirected', 'type']) {
        Object.defineProperty(response, key, { value: original[key] });
      }
      Object.defineProperty(response, 'clone', { value() {
        return preserveResponseMetadata(Response.prototype.clone.call(this), original);
      } });
      return response;
    }

    async function inspectFetch(response, url, sequence) {
      try {
        await configured;
        const config = getConfig();
        const body = response.clone().text();
        if (!config.forceMax && !config.forcedHeight) {
          // Auto never waits for the response body.
          body.then(text => reportPolicy(selectManifest(text, url, config, sequence), config, url, sequence)).catch(() => {});
          return response;
        }
        const text = await body;
        const current = getConfig();
        const result = selectManifest(text, url, current, sequence);
        if (!result.changed) { reportPolicy(result, current, url, sequence); return response; }
        const headers = new Headers(response.headers);
        headers.delete('content-length');
        headers.delete('content-encoding');
        const selected = new Response(result.text, { status: response.status, statusText: response.statusText, headers });
        // Relative URL resolution must also survive a player's response.clone().
        preserveResponseMetadata(selected, { url: response.url, redirected: response.redirected, type: response.type });
        reportPolicy(result, current, url, sequence);
        return selected;
      } catch {
        return response;
      }
    }

    window.fetch = async function (...args) {
      const sequence = ++observationSequence;
      // The resource, method, headers, body, credentials and abort signal stay native.
      const response = await originalFetch.apply(this, args);
      try {
        const resource = args[0];
        const url = response.url || (typeof resource === 'string' ? resource : resource?.url || String(resource));
        const method = String(args[1]?.method || resource?.method || 'GET').toUpperCase();
        if (method !== 'GET' || sequence < pageStart) return response;
        const request = classifyMediaRequest(url);
        recovery.observeSegment(request, response.status, sequence);
        if (!response.ok) return response;
        analyzeUrl(request, sequence);
        if (response.status !== 200 || !manifestResponse(request, response.headers.get('content-type'))) return response;
        return await inspectFetch(response, url, sequence);
      } catch { return response; }
    };

    function xhrSelection(xhr, nativeValue) {
      try {
        const state = xhrStates.get(xhr);
        if (!state || state.method !== 'GET' || xhr.readyState !== 4 || xhr.status !== 200) return nativeValue;
        state.request ??= classifyMediaRequest(xhr.responseURL || state.url);
        state.manifest ??= manifestResponse(state.request, xhr.getResponseHeader('content-type'));
        if (!state.manifest) return nativeValue;
        state.values ??= new Map();
        if (state.values.has(nativeValue)) return state.values.get(nativeValue);
        let text;
        let format;
        if (typeof nativeValue === 'string') { text = nativeValue; format = 'text'; }
        else if (nativeValue instanceof ArrayBuffer) { text = new TextDecoder().decode(nativeValue); format = 'buffer'; }
        else if (nativeValue?.documentElement?.localName === 'MPD') {
          text = new XMLSerializer().serializeToString(nativeValue); format = 'xml';
        } else return nativeValue;
        // All getters see one selection, even if preferences change between reads.
        if (!state.result) {
          state.config = getConfig();
          state.result = selectManifest(text, xhr.responseURL || state.url, state.config, state.sequence);
        }
        const result = state.result;
        let selected = nativeValue;
        if (result.changed) {
          selected = format === 'text' ? result.text : format === 'buffer'
            ? new TextEncoder().encode(result.text).buffer
            : new DOMParser().parseFromString(result.text, 'application/xml');
          if (format === 'xml') {
            // A synthetic XML document would otherwise resolve relative URLs
            // against the page. Restore the response's inherited XML base.
            selected.documentElement.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:base', nativeValue.documentElement.baseURI);
          }
        }
        state.values.set(nativeValue, selected);
        if (!state.reported) {
          state.reported = true;
          reportPolicy(result, state.config, xhr.responseURL || state.url, state.sequence);
        }
        return selected;
      } catch { return nativeValue; }
    }

    function inspectXhr() {
      try {
        const state = xhrStates.get(this);
        if (!state || this.readyState !== 4 || state.inspected) return;
        state.inspected = true;
        if (state.method !== 'GET' || state.sequence < pageStart) return;
        state.request ??= classifyMediaRequest(this.responseURL || state.url);
        recovery.observeSegment(state.request, this.status, state.sequence);
        if (this.status >= 200 && this.status < 300) analyzeUrl(state.request, state.sequence);
      } catch { /* Preserve native event delivery. */ }
    }

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      // Native open may abort an earlier request on this object. Let that finish
      // before installing the new request's state.
      const result = originalOpen.apply(this, [method, url, ...rest]);
      try {
        xhrStates.set(this, { url: String(url), method: String(method).toUpperCase(),
          sequence: ++observationSequence, inspected: false });
        if (!observedXhrs.has(this)) {
          observedXhrs.add(this);
          const keys = Object.keys(descriptors);
          const installed = [];
          try {
            if (keys.some(key => !descriptors[key]?.get || Object.hasOwn(this, key))) throw new Error('Response getters unavailable');
            for (const key of keys) {
              const descriptor = descriptors[key];
              Object.defineProperty(this, key, { configurable: true, get() {
                const nativeValue = descriptor.get.call(this);
                return xhrSelection(this, nativeValue);
              } });
              installed.push(key);
            }
          } catch {
            for (const key of installed) delete this[key];
          }
          this.addEventListener('readystatechange', inspectXhr);
        }
      } catch { /* Observation failure leaves native requests intact. */ }
      return result;
    };

    document.addEventListener('error', event => {
      const video = event.target;
      if (event.isTrusted && video?.tagName === 'VIDEO' && video.error?.code >= 2) {
        recovery.requestRecovery(video);
      }
    }, true);
    window.addEventListener('message', event => {
      if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'PMR_QUALITY_BUFFER_ERROR') return;
      const sourceUrl = event.data.payload?.sourceUrl;
      if (typeof sourceUrl !== 'string') return;
      const player = Array.from(document.querySelectorAll('video')).find(video =>
        (video.currentSrc || video.src) === sourceUrl);
      if (player) recovery.requestRecovery(player);
    });
  }

  Object.assign(window.__PMR_QUALITY_MODULES__, { initNetworkHooks });
})();
