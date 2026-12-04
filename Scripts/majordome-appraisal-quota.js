;(function ($, window, document) {
    'use strict';

    const states = new Map();
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const number = new Intl.NumberFormat('en-US');
    const refreshIntervalMs = 5000;
    const cachedCheckLabel = 'Refresh last reported balance';
    const liveCheckLabel = 'Check live balance. Uses 1 MarketCheck call. Data fees may apply.';

    function canCheckLive(response) {
        return response?.Status === 'ok' && response.Quota?.CanCheckLive === true;
    }

    function usableQuota(response) {
        const quota = response?.Status === 'ok' ? response.Quota : null;
        const reset = Date.parse(quota?.ResetAt);
        const expired = Number.isFinite(reset) && reset <= Date.now();
        const remaining = quota?.Remaining;
        return !expired && Number.isSafeInteger(remaining) && remaining >= 0 ? quota : null;
    }

    function render(panel, response) {
        const quota = usableQuota(response);
        const remaining = quota?.Remaining;
        const value = panel.querySelector('[data-appraisal-quota-value]');
        const badge = panel.querySelector('[data-appraisal-quota-badge]') || value;
        const detail = panel.querySelector('[data-appraisal-quota-detail]');
        const button = panel.querySelector('[data-appraisal-live-quota-check]');
        if (button) {
            const label = canCheckLive(response) ? liveCheckLabel : cachedCheckLabel;
            button.setAttribute('title', label);
            button.setAttribute('aria-label', label);
        }
        panel.hidden = !quota && !panel.dataset.appraisalLiveQuotaUrl;
        panel.classList.toggle('d-flex', !panel.hidden);
        value.hidden = detail.hidden = !quota;
        badge.classList.toggle('text-bg-success', remaining > 100);
        badge.classList.toggle('text-bg-warning', remaining >= 10 && remaining <= 100);
        badge.classList.toggle('text-bg-danger', remaining < 10);
        if (!quota) return;

        const reset = Date.parse(quota.ResetAt);

        value.textContent = number.format(remaining);

        const observed = Date.parse(quota?.ObservedAt);
        detail.textContent = [
            Number.isFinite(observed) ? 'Last reported ' + date.format(observed) : '',
            Number.isFinite(reset) ? 'Resets ' + date.format(reset) : ''
        ].filter(Boolean).join(' | ');
    }

    function storeSnapshot(state, response) {
        state.response = response;
        state.readAt = Date.now();
        state.panels.forEach(function (panel) { render(panel, response); });
    }

    function read(url, state) {
        state.request = Promise.resolve($.ajax({ url: url, method: 'GET', dataType: 'json', cache: false, timeout: 10000 }))
            .catch(function () { return null; })
            .then(function (response) {
                state.request = null;
                storeSnapshot(state, response);
            });
        return state.request;
    }

    function checkLive(panel, button, state) {
        if (state.liveRequest) return state.liveRequest;
        const token = document.querySelector('[data-appraisal-research-form] input[name="__RequestVerificationToken"]')?.value;
        const error = panel.querySelector('[data-appraisal-live-quota-error]');
        if (!token) {
            error.textContent = 'Refresh the page before checking the live balance.';
            error.hidden = false;
            return Promise.resolve();
        }

        button.disabled = true;
        error.hidden = true;
        state.liveRequest = Promise.resolve(state.queued || state.request)
            .then(function () {
                return $.ajax({
                    url: panel.dataset.appraisalLiveQuotaUrl,
                    method: 'POST',
                    data: { __RequestVerificationToken: token },
                    dataType: 'json',
                    timeout: 25000
                });
            })
            .then(function (response) {
                if (!usableQuota(response)) {
                    throw new Error(response?.Status === 'busy'
                        ? 'Another live balance check is in progress.'
                        : 'A current MarketCheck balance was unavailable.');
                }
                storeSnapshot(state, response);
            })
            .catch(function (failure) {
                error.textContent = failure instanceof Error ? failure.message : 'The live balance check failed.';
                error.hidden = false;
            })
            .finally(function () {
                state.liveRequest = null;
                button.disabled = false;
            });
        return state.liveRequest;
    }

    function refresh(container, force = false) {
        const panel = container?.querySelector('[data-appraisal-quota-url]');
        const url = panel?.dataset.appraisalQuotaUrl;
        if (!url) return Promise.resolve();

        if (!states.has(url)) {
            states.set(url, { panels: new Set(), readAt: 0, response: null, request: null, queued: null, liveRequest: null });
        }
        const state = states.get(url);
        if (!state.panels.has(panel)) {
            state.panels.add(panel);
            const button = panel.querySelector('[data-appraisal-live-quota-check]');
            if (button) button.addEventListener('click', function () {
                return canCheckLive(state.response) ? checkLive(panel, button, state) : refresh(container, true);
            });
        }
        if (state.readAt) render(panel, state.response);
        if (state.liveRequest) return state.liveRequest;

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
}(jQuery, window, document));
