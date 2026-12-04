;(function ($, window) {
    'use strict';

    const states = new Map();
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const number = new Intl.NumberFormat('en-US');
    const refreshIntervalMs = 5000;

    function render(panel, response) {
        const quota = response?.Status === 'ok' ? response.Quota : null;
        const reset = Date.parse(quota?.ResetAt);
        const expired = Number.isFinite(reset) && reset <= Date.now();
        const remaining = quota?.Remaining;
        const available = !expired && Number.isSafeInteger(remaining) && remaining >= 0;
        panel.hidden = !available;
        panel.classList.toggle('d-flex', available);
        if (!available) return;

        const value = panel.querySelector('[data-appraisal-quota-value]');
        const detail = panel.querySelector('[data-appraisal-quota-detail]');

        value.textContent = number.format(remaining);
        value.classList.toggle('text-bg-success', remaining > 100);
        value.classList.toggle('text-bg-warning', remaining >= 10 && remaining <= 100);
        value.classList.toggle('text-bg-danger', remaining < 10);

        const observed = Date.parse(quota?.ObservedAt);
        detail.textContent = [
            Number.isFinite(observed) ? 'Last reported ' + date.format(observed) : '',
            Number.isFinite(reset) ? 'Resets ' + date.format(reset) : ''
        ].filter(Boolean).join(' | ');
    }

    function read(url, state) {
        state.request = Promise.resolve($.ajax({ url: url, method: 'GET', dataType: 'json', cache: false, timeout: 10000 }))
            .catch(function () { return null; })
            .then(function (response) {
                state.response = response;
                state.readAt = Date.now();
                state.request = null;
                state.panels.forEach(function (panel) { render(panel, response); });
            });
        return state.request;
    }

    function refresh(container, force = false) {
        const panel = container?.querySelector('[data-appraisal-quota-url]');
        const url = panel?.dataset.appraisalQuotaUrl;
        if (!url) return Promise.resolve();

        if (!states.has(url)) {
            states.set(url, { panels: new Set(), readAt: 0, response: null, request: null, queued: null });
        }
        const state = states.get(url);
        state.panels.add(panel);
        if (state.readAt) render(panel, state.response);

        if (state.request) {
            if (!force) return state.request;
            // A completed appraisal may have reported new quota while a previous read was in flight.
            if (!state.queued) {
                state.queued = state.request.then(function () {
                    state.queued = null;
                    return read(url, state);
                });
            }
            return state.queued;
        }
        if (!force && Date.now() - state.readAt < refreshIntervalMs) return Promise.resolve();
        return read(url, state);
    }

    window.majordomeAppraisalQuota = { refresh: refresh };
}(jQuery, window));
