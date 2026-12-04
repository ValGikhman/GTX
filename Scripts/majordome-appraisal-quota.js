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

    function checkBalance(panel, button, state, url) {
        if (state.manualRequest) return state.manualRequest;
        const live = canCheckLive(state.response);
        const token = live ? document.querySelector('[data-appraisal-research-form] input[name="__RequestVerificationToken"]')?.value : null;
        const previous = usableQuota(state.response);
        const feedback = panel.querySelector('[data-appraisal-quota-feedback]');
        const error = panel.querySelector('[data-appraisal-live-quota-error]');
        const icon = button.querySelector('[data-appraisal-quota-refresh-icon]');
        const spinner = button.querySelector('[data-appraisal-quota-spinner]');
        function showFeedback(message) {
            if (!feedback) return;
            feedback.textContent = message;
            feedback.hidden = !message;
        }
        function setPending(pending) {
            button.disabled = pending;
            if (icon && spinner) {
                icon.hidden = pending;
                spinner.hidden = !pending;
            }
        }
        function showError(message) {
            showFeedback('');
            error.textContent = message;
            error.hidden = false;
        }
        if (live && !token) {
            showError('Refresh the page before checking the live balance.');
            return Promise.resolve();
        }

        setPending(true);
        error.hidden = true;
        showFeedback('Checking balance...');
        state.manualRequest = Promise.resolve(state.queued || state.request)
            .then(function () {
                return $.ajax({
                    url: live ? panel.dataset.appraisalLiveQuotaUrl : url,
                    method: live ? 'POST' : 'GET',
                    data: live ? { __RequestVerificationToken: token } : undefined,
                    cache: false,
                    dataType: 'json',
                    timeout: live ? 25000 : 10000
                });
            })
            .then(function (response) {
                const quota = usableQuota(response);
                if (response?.Status !== 'ok' || (live && !quota)) {
                    showError(response?.Status === 'busy'
                        ? 'Another live balance check is in progress.'
                        : live ? 'A current MarketCheck balance was unavailable.' : 'Could not refresh the MarketCheck balance.');
                    return;
                }
                storeSnapshot(state, response);
                if (!quota) {
                    showFeedback('No current balance has been reported.');
                    return;
                }
                if (live) {
                    showFeedback('Live balance checked.');
                    return;
                }
                const unchanged = previous?.Remaining === quota.Remaining &&
                    previous.ObservedAt === quota.ObservedAt && previous.ResetAt === quota.ResetAt;
                showFeedback(unchanged ? 'Balance checked. The last reported count is unchanged.' : 'Latest reported balance loaded.');
            })
            .catch(function () {
                showError(live ? 'The live balance check failed.' : 'Could not refresh the MarketCheck balance.');
            })
            .finally(function () {
                state.manualRequest = null;
                setPending(false);
            });
        return state.manualRequest;
    }

    function refresh(container, force = false) {
        const panel = container?.querySelector('[data-appraisal-quota-url]');
        const url = panel?.dataset.appraisalQuotaUrl;
        if (!url) return Promise.resolve();

        if (!states.has(url)) {
            states.set(url, { panels: new Set(), readAt: 0, response: null, request: null, queued: null, manualRequest: null });
        }
        const state = states.get(url);
        if (!state.panels.has(panel)) {
            state.panels.add(panel);
            const button = panel.querySelector('[data-appraisal-live-quota-check]');
            if (button) button.addEventListener('click', function () { return checkBalance(panel, button, state, url); });
        }
        if (state.readAt) render(panel, state.response);
        if (state.manualRequest) return state.manualRequest;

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
