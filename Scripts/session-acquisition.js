;(function ($, window) {
    'use strict';

    const dayMilliseconds = 24 * 60 * 60 * 1000;
    const trafficChannels = new Map([
        ['google_ads', { label: 'Google Ads', order: 0, color: '#0d6efd' }],
        ['meta', { label: 'Meta', order: 1, color: '#198754' }],
        ['other', { label: 'Other', order: 2, color: '#64748b' }]
    ]);
    const facetColors = ['#0d6efd', '#198754', '#6f42c1', '#fd7e14', '#0dcaf0', '#dc3545', '#64748b'];
    const filterDimensions = { trafficChannel: 'traffic', browser: 'browser', deviceType: 'device', country: 'country' };
    const sourceSignals = new Map([
        ['gclid', 'Google Ads click ID (GCLID)'], ['gbraid', 'Google Ads click ID (GBRAID)'], ['wbraid', 'Google Ads click ID (WBRAID)'],
        ['ttclid', 'TikTok Ads click ID'], ['msclkid', 'Microsoft Ads click ID'], ['utm', 'Campaign tags'],
        ['fbclid', 'Meta click ID'], ['referrer', 'Referring site'], ['none', 'Direct / unknown']
    ]);

    function signalLabel(evidence) {
        return sourceSignals.get(evidence) || evidence || 'Direct / unknown';
    }

    function dateBuckets(startDate, endDate) {
        const startUtc = Date.parse(startDate + 'T00:00:00Z');
        const endUtc = Date.parse(endDate + 'T00:00:00Z');
        const dayCount = (endUtc - startUtc) / dayMilliseconds + 1;
        if (dayCount <= 366) {
            const labels = Array.from({ length: dayCount }, (_, index) =>
                new Date(startUtc + index * dayMilliseconds).toISOString().slice(0, 10));
            return { labels, keyFor: date => date, daily: true };
        }

        const startYear = Number(startDate.slice(0, 4));
        const endYear = Number(endDate.slice(0, 4));
        const labels = [];
        if (endYear - startYear <= 12) {
            const startMonth = startYear * 12 + Number(startDate.slice(5, 7)) - 1;
            const endMonth = endYear * 12 + Number(endDate.slice(5, 7)) - 1;
            for (let month = startMonth; month <= endMonth; month++) {
                labels.push(String(Math.floor(month / 12)).padStart(4, '0') + '-' + String(month % 12 + 1).padStart(2, '0'));
            }
            return { labels, keyFor: date => date.slice(0, 7) };
        }

        const step = Math.max(1, Math.ceil((endYear - startYear) / 100));
        function yearLabel(year) {
            const first = startYear + Math.floor((year - startYear) / step) * step;
            return step === 1 ? String(first) : first + '-' + Math.min(endYear, first + step - 1);
        }
        for (let year = startYear; year <= endYear; year += step) labels.push(yearLabel(year));
        return { labels, keyFor: date => yearLabel(Number(date.slice(0, 4))) };
    }

    function summarizeChannels(points, buckets) {
        const indexes = new Map(buckets.labels.map((label, index) => [label, index]));
        const groups = new Map();
        points.forEach(point => {
            const index = indexes.get(buckets.keyFor(point.date));
            if (index === undefined) return;
            const key = trafficChannels.has(point.trafficChannel) ? point.trafficChannel : 'other';
            if (!groups.has(key)) groups.set(key, { key, ...trafficChannels.get(key), count: 0, counts: buckets.labels.map(() => 0) });
            const group = groups.get(key);
            group.count += point.sessions;
            group.counts[index] += point.sessions;
        });
        return Array.from(groups.values()).sort((a, b) => a.order - b.order);
    }

    function renderLegend(legend, groups, formatNumber, onSelect, dropdownToggle) {
        return groups.map(group => {
            const item = document.createElement('li');
            item.className = 'mw-100';
            const control = onSelect ? document.createElement('button') : item;
            if (dropdownToggle) {
                control.classList.add('dropdown-item', 'd-flex', 'align-items-center', 'gap-2', 'rounded-2', 'small', 'text-wrap');
            } else {
                control.classList.add('inventory-dashboard-legend-item', 'mw-100');
            }
            control.style.setProperty('--dashboard-location-color', group.color);
            if (onSelect) {
                control.type = 'button';
                control.setAttribute('aria-pressed', 'false');
                control.setAttribute('aria-controls', 'session-acquisition-grid');
                control.addEventListener('click', () => {
                    onSelect(group);
                    dropdownToggle?.focus();
                });
                item.appendChild(control);
            }
            const swatch = document.createElement('span');
            swatch.className = 'inventory-dashboard-swatch';
            swatch.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.className = 'text-break';
            label.textContent = group.label;
            const count = document.createElement('strong');
            count.className = 'text-nowrap';
            if (dropdownToggle) count.classList.add('ms-auto');
            count.textContent = formatNumber.format(group.count);
            control.append(swatch, label, count);
            legend.appendChild(item);
            return control;
        });
    }

    function bindFilters(grid) {
        const charts = new Map();
        let applied = {};
        let requested = applied;

        function apply(next) {
            requested = next;
            grid.filter(next, success => {
                if (requested !== next) return;
                if (success) {
                    applied = next;
                    charts.forEach((chart, dimension) => chart.update(applied[dimension]?.key));
                } else {
                    requested = applied;
                }
            });
        }

        grid.clearButton.addEventListener('click', () => {
            const active = Object.keys(filterDimensions).find(dimension => applied[dimension]);
            if (active) charts.get(active)?.focus(applied[active].key);
            apply({});
        });

        return {
            watch(dimension, chart) { charts.set(dimension, chart); },
            toggle(dimension, group) {
                const next = { ...requested };
                if (next[dimension]?.key === group.key) delete next[dimension];
                else next[dimension] = group;
                apply(next);
            }
        };
    }

    function bindChartLegend(legend, groups, formatNumber, filters, dimension, updateChart, dropdownToggle) {
        const controls = renderLegend(legend, groups, formatNumber, filters ? group => filters.toggle(dimension, group) : null, dropdownToggle);
        if (!filters) return;

        const selection = dropdownToggle?.querySelector('[data-session-country-selection]');
        const defaultLabel = selection?.textContent;
        const activeClass = dropdownToggle ? 'active' : 'is-active';
        filters.watch(dimension, {
            update(selectedKey) {
                controls.forEach((button, index) => {
                    const active = groups[index].key === selectedKey;
                    button.classList.toggle(activeClass, active);
                    button.setAttribute('aria-pressed', String(active));
                });
                if (selection) selection.textContent = groups.find(group => group.key === selectedKey)?.label ?? defaultLabel;
                updateChart(selectedKey);
            },
            focus(selectedKey) {
                const control = dropdownToggle ?? controls[groups.findIndex(group => group.key === selectedKey)];
                control?.focus();
            }
        });
    }

    function sliceOffsets(groups, selectedKey) {
        return groups.map(group => group.key === selectedKey ? 8 : 0);
    }

    function configureDonut(options, dataset, canvas, groups, filters, dimension, selectedKey) {
        options.cutout = '68%';
        if (!filters) return;

        dataset.offset = sliceOffsets(groups, selectedKey);
        dataset.hoverOffset = 4;
        options.onHover = (_, elements) => { canvas.style.cursor = elements.length ? 'pointer' : ''; };
        options.onClick = (_, elements) => {
            if (elements.length) filters.toggle(dimension, groups[elements[0].index]);
        };
    }

    function radialTooltip(groups, formatNumber) {
        const total = groups.reduce((sum, group) => sum + group.count, 0);
        const formatShare = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
        return {
            callbacks: {
                label(item) {
                    return ' ' + formatNumber.format(item.raw) + ' sessions (' + formatShare.format(item.raw / total) + ')';
                }
            }
        };
    }

    function renderFacetChart(card, filters) {
        const dimension = card.dataset.sessionFacet;
        const canvas = card.querySelector('[data-session-facet-canvas]');
        const data = card.querySelector('[data-session-facet-data]');
        const legend = card.querySelector('[data-session-facet-legend]');
        const dropdownToggle = card.querySelector('[data-bs-toggle="dropdown"]');
        if (!canvas || !data || !legend) return;

        const groups = JSON.parse(data.textContent).map(({ label, sessions }, index) => ({
            key: label, label, count: sessions, color: facetColors[index % facetColors.length]
        }));
        if (!groups.length) return;
        const formatNumber = new Intl.NumberFormat();
        let chart;
        bindChartLegend(legend, groups, formatNumber, filters, dimension, selectedKey => {
            if (chart) {
                chart.data.datasets[0].offset = sliceOffsets(groups, selectedKey);
                chart.update('none');
            }
        }, dropdownToggle);
        if (typeof window.Chart !== 'function') return;

        const dataset = { data: groups.map(group => group.count), backgroundColor: groups.map(group => group.color), borderWidth: 0 };
        const options = {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            plugins: { legend: { display: false }, tooltip: radialTooltip(groups, formatNumber) }
        };
        configureDonut(options, dataset, canvas, groups, filters, dimension);
        chart = new window.Chart(canvas, {
            type: 'doughnut',
            data: { labels: groups.map(group => group.label), datasets: [dataset] },
            options
        });
    }

    function renderChannelChart(data, filters) {
        const canvas = document.getElementById('session-acquisition-chart');
        if (!canvas) return;

        const buckets = dateBuckets(data.dataset.start, data.dataset.end);
        const groups = summarizeChannels(JSON.parse(data.textContent), buckets);
        if (!groups.length) return;

        const formatNumber = new Intl.NumberFormat();
        const plot = document.getElementById('session-acquisition-plot');
        const picker = document.getElementById('session-acquisition-chart-picker');
        const chartTotal = document.getElementById('session-acquisition-chart-total');
        const donutTotal = document.getElementById('session-acquisition-donut-total');
        let chart;
        let chartType = 'doughnut';
        let selectedKey;
        bindChartLegend(document.getElementById('session-acquisition-legend'), groups, formatNumber, filters, 'trafficChannel', key => {
            selectedKey = key;
            if (chart && chartType === 'doughnut') {
                chart.data.datasets[0].offset = sliceOffsets(groups, selectedKey);
                chart.update('none');
            }
        });
        if (typeof window.Chart !== 'function') return;

        function drawChart(type) {
            if (chart) chart.destroy();
            const donut = type === 'doughnut';
            const radial = donut || type === 'pie' || type === 'polarArea';
            plot.classList.toggle('session-acquisition-round-plot', radial);
            chartTotal.classList.toggle('d-none', donut);
            donutTotal.classList.toggle('d-none', !donut);
            canvas.style.cursor = '';
            const chartStyle = window.getComputedStyle(plot);
            const ink = chartStyle.getPropertyValue('--dashboard-ink').trim() || chartStyle.color;
            const inkChannels = chartStyle.getPropertyValue('--bs-body-color-rgb').trim() || '148, 163, 184';
            const gridColor = 'rgba(' + inkChannels + ', .22)';
            const borderColor = 'rgba(' + inkChannels + ', .45)';
            const tickFont = { size: 11, weight: '600' };
            const options = {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                color: ink,
                plugins: { legend: { display: false } }
            };
            if (radial) {
                options.plugins.tooltip = radialTooltip(groups, formatNumber);
                const dataset = { data: groups.map(group => group.count), backgroundColor: groups.map(group => group.color), borderWidth: 0 };
                if (donut) configureDonut(options, dataset, canvas, groups, filters, 'trafficChannel', selectedKey);
                if (type === 'polarArea') {
                    options.scales = {
                        r: {
                            beginAtZero: true,
                            angleLines: { color: gridColor },
                            grid: { color: gridColor },
                            ticks: { color: ink, font: tickFont, precision: 0, showLabelBackdrop: false }
                        }
                    };
                }
                chart = new window.Chart(canvas, {
                    type,
                    data: {
                        labels: groups.map(group => group.label),
                        datasets: [dataset]
                    },
                    options
                });
                return;
            }

            const scatter = type === 'scatter';
            const horizontal = type === 'horizontal';
            const stacked = type === 'stacked';
            const line = type === 'line' || type === 'area' || type === 'stepped';
            const categoryAxis = horizontal ? 'y' : 'x';
            const valueAxis = horizontal ? 'x' : 'y';
            options.indexAxis = categoryAxis;
            options.interaction = scatter ? { mode: 'nearest', intersect: true } : { mode: 'index', axis: categoryAxis, intersect: false };
            options.scales = {
                [categoryAxis]: {
                    type: 'category',
                    stacked,
                    border: { color: borderColor },
                    ticks: {
                        color: ink,
                        font: tickFont,
                        autoSkip: false,
                        maxRotation: 0,
                        callback(value) {
                            const shortDay = buckets.daily && this.chart.width < 576;
                            const spacing = horizontal ? 24 : shortDay ? 48 : 80;
                            const axisSize = horizontal ? this.height : this.width;
                            const last = buckets.labels.length - 1;
                            const intervals = Math.min(last, Math.max(1, Math.floor(axisSize / spacing) - 1));
                            if (intervals > 0) {
                                const slot = Math.round(value * intervals / last);
                                if (value !== Math.round(slot * last / intervals)) return;
                            }
                            const label = this.getLabelForValue(value);
                            return shortDay ? label.slice(5) : label;
                        }
                    },
                    grid: { display: false }
                },
                [valueAxis]: {
                    beginAtZero: true,
                    stacked,
                    border: { color: borderColor },
                    grid: { color: gridColor },
                    ticks: { color: ink, font: tickFont, precision: 0 }
                }
            };
            chart = new window.Chart(canvas, {
                type: scatter ? 'scatter' : line ? 'line' : 'bar',
                data: {
                    labels: buckets.labels,
                    datasets: groups.map(group => ({
                        label: group.label,
                        data: scatter ? group.counts.map((count, bucket) => ({ x: buckets.labels[bucket], y: count })) : group.counts,
                        backgroundColor: type === 'area' ? group.color + '38' : group.color,
                        borderColor: group.color,
                        fill: type === 'area',
                        stepped: type === 'stepped',
                        pointRadius: !scatter && buckets.labels.length > 31 ? 0 : 3
                    }))
                },
                options
            });
        }

        $(picker).on('click', '[data-session-chart-type]', function () {
            const nextType = this.dataset.sessionChartType;
            if (nextType === chartType) return;
            picker.querySelectorAll('[data-session-chart-type]').forEach(option => {
                option.classList.toggle('active', option === this);
                option.setAttribute('aria-pressed', option === this ? 'true' : 'false');
            });
            const trigger = picker.querySelector('#session-acquisition-chart-type');
            trigger.querySelector('[data-session-chart-label]').textContent = this.dataset.sessionChartLabel;
            trigger.querySelector('[data-session-chart-icon]').className = 'bi ' + this.dataset.sessionChartIcon;
            chartType = nextType;
            drawChart(chartType);
        });
        drawChart(chartType);
        if (typeof window.MutationObserver === 'function') {
            new window.MutationObserver(() => drawChart(chartType))
                .observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
        }
    }

    function bindDetails($grid, getFilters, timeZone) {
        const url = $grid.attr('data-details-url');
        let expanded = null;

        function closeDetails() {
            if (!expanded) return;
            const panel = expanded;
            expanded = null;
            panel.button.setAttribute('aria-expanded', 'false');
            panel.button.closest('tr').classList.remove('is-expanded');
            panel.row.classList.add('d-none');
            $(panel.results).empty();
            if (panel.request) panel.request.abort();
        }

        function loadVisits(panel, page, moveFocus) {
            if (panel.request) return;
            panel.status.textContent = 'Loading sessions...';
            panel.results.setAttribute('aria-busy', 'true');
            const data = { eventId: panel.eventId, page, timeZone };
            if (panel.filters.browser) data.browser = panel.filters.browser.key;
            if (panel.filters.deviceType) data.deviceType = panel.filters.deviceType.key;
            if (panel.filters.country) data.country = panel.filters.country.key;
            const request = $.ajax({
                url,
                data,
                dataType: 'html',
                cache: false
            });
            panel.request = request;
            request.done(markup => {
                if (expanded !== panel) return;
                const $partial = $($.parseHTML(markup, document, false)).filter('[data-session-details-response]');
                if ($partial.length !== 1 || $partial.attr('data-session-details-response') !== panel.eventId) {
                    panel.status.textContent = 'Session details are unavailable. Refresh the page and try again.';
                    return;
                }
                $partial.find('[data-session-signal]').each(function () {
                    this.textContent = signalLabel(this.dataset.sessionSignal);
                });
                panel.status.textContent = '';
                $(panel.results).empty().append($partial);
                if (moveFocus) panel.results.focus();
            }).fail((_, status) => {
                if (expanded !== panel || status === 'abort') return;
                panel.status.textContent = 'Could not load sessions. Close and reopen this row to retry.';
            }).always(() => {
                panel.results.removeAttribute('aria-busy');
                panel.request = null;
            });
        }

        $grid.on('addgrid:render', closeDetails);
        $grid.on('click', '[data-session-details-toggle]', function () {
            const wasExpanded = expanded && expanded.button === this;
            closeDetails();
            if (wasExpanded) return;

            const item = $grid.addGrid('getDataItem', this.closest('tr'));
            const row = document.getElementById(this.getAttribute('aria-controls'));
            if (!item || !item.eventId || !row) return;

            expanded = {
                button: this,
                row,
                eventId: item.eventId,
                filters: getFilters(),
                status: row.querySelector('[data-session-details-status]'),
                results: row.querySelector('[data-session-details-results]')
            };
            this.setAttribute('aria-expanded', 'true');
            this.closest('tr').classList.add('is-expanded');
            row.classList.remove('d-none');
            loadVisits(expanded, 1, false);
        });
        $grid.on('click', '[data-session-details-page]', function () {
            if (expanded && expanded.row.contains(this)) loadVisits(expanded, Number(this.dataset.sessionDetailsPage), true);
        });
    }

    function readGridRows(data) {
        return Array.from(data.rows, row => {
            const key = trafficChannels.has(row.dataset.trafficChannel) ? row.dataset.trafficChannel : 'other';
            const localDate = row.dataset.localDate;
            const sessionCount = Number(row.dataset.sessions);
            return {
                detailId: 'session-acquisition-detail-' + localDate + '-' + key,
                eventId: sessionCount > 0 ? row.dataset.eventId : null,
                sessionCount,
                localDate,
                date: row.cells[0].textContent,
                trafficCategory: row.cells[1].textContent,
                sessions: row.cells[2].textContent,
                trafficChannel: key,
                trafficOrder: trafficChannels.get(key).order
            };
        });
    }

    function renderGrid(dates, timeZone) {
        const data = document.getElementById('session-acquisition-grid-data');
        if (!data || typeof $.fn.addGrid !== 'function') return;

        const columns = [
            { field: 'detailId', title: '', width: 38, sortable: false, resizable: false, reorderable: false,
                cellClass: 'inventory-dashboard-expand-cell', template: '#session-acquisition-expand-template' },
            { field: 'date', sortField: 'localDate', title: timeZone === 'UTC' ? 'Date (UTC)' : 'Date', width: 'clamp(4.375rem, 20vw, 6.25rem)' },
            { field: 'trafficCategory', sortField: 'trafficOrder', title: 'Category', width: 'clamp(3.5rem, 16vw, 5.5rem)' },
            { field: 'sessions', title: 'Sessions', width: 'clamp(3.5rem, 15vw, 4.75rem)', sortField: 'sessionCount', cellClass: 'text-end' }
        ];
        columns.forEach(column => {
            if (column.sortable === false) return;
            column.titleHtml = '<button type="button" class="session-acquisition-sort btn p-0 border-0 text-reset">' + column.title + '</button>';
        });
        const rows = readGridRows(data);
        const hasMore = data.dataset.hasMore === 'true';
        const $grid = $('#session-acquisition-grid');
        let appliedFilters = {};
        $grid.removeClass('d-none').addGrid({
            data: rows,
            columns,
            detailTemplate: '#session-acquisition-details-template',
            detailRowId: item => item.detailId,
            detailCellClass: 'p-0',
            rowClass: 'inventory-dashboard-main-row',
            tableClass: 'table align-middle mb-0',
            pageSize: 24, // Eight complete days when sorted by date.
            height: null,
            defaultSort: [{ field: 'date', dir: 'desc' }, { field: 'trafficCategory', dir: 'asc' }],
            searchable: false,
            showSearch: false,
            filterable: false,
            showFilterChips: false,
            recordType: { singular: 'group', plural: 'groups', icon: 'bi bi-list-ul' },
            alternateRows: true,
            selectable: false,
            groupable: false,
            exportToExcel: false,
            exportToPdf: false
        });
        bindDetails($grid, () => appliedFilters, timeZone);
        $(data).closest('table').remove();

        const clearButton = document.getElementById('session-acquisition-clear-filter');
        const filterLabel = clearButton.querySelector('[data-session-filter-label]');
        const limit = document.getElementById('session-acquisition-grid-limit');
        const groupLimit = limit.querySelector('[data-session-group-limit]');
        const status = document.getElementById('session-acquisition-grid-status');
        const formatNumber = new Intl.NumberFormat();
        const loadedChannels = new Map();
        let pending;

        function announce(message, visible) {
            status.classList.toggle('visually-hidden', !visible);
            status.textContent = message;
        }

        function filter(selections, completed) {
            if (pending) {
                const previous = pending;
                pending = null;
                previous.abort();
            }
            $grid.removeAttr('aria-busy');

            const activeDimensions = Object.keys(filterDimensions).filter(dimension => selections[dimension]);
            const labels = activeDimensions.map(dimension => {
                const label = selections[dimension].label;
                return dimension === 'trafficChannel' ? label : label + ' (' + filterDimensions[dimension] + ')';
            }).join(', ');

            function apply(filteredRows, truncated) {
                appliedFilters = selections;
                $grid.addGrid('setData', filteredRows, { preserveState: true, resetPage: true });
                clearButton.classList.toggle('d-none', !labels);
                filterLabel.textContent = labels;
                limit.classList.toggle('d-none', !truncated);
                groupLimit.textContent = formatNumber.format(filteredRows.length);
                announce(labels ? 'Showing session groups for ' + labels + '.' : 'Showing all session groups.', false);
                completed(true);
            }

            if (!activeDimensions.length) {
                apply(rows, hasMore);
                return;
            }

            const channel = selections.trafficChannel;
            const trafficOnly = channel && activeDimensions.length === 1;
            if (trafficOnly) {
                const loaded = loadedChannels.get(channel.key);
                if (loaded) {
                    apply(loaded.rows, loaded.hasMore);
                    return;
                }

                const matches = rows.filter(row => row.trafficChannel === channel.key && row.sessionCount > 0);
                if (!hasMore || matches.reduce((sum, row) => sum + row.sessionCount, 0) === channel.count) {
                    apply(matches, false);
                    return;
                }
            }

            function failed() {
                announce('Could not filter sessions. Select the chart item again to retry.', true);
                completed(false);
            }

            $grid.attr('aria-busy', 'true');
            announce('Loading session groups for ' + labels + '...', true);
            const query = { startDate: dates.start, endDate: dates.end, timeZone };
            activeDimensions.forEach(dimension => { query[dimension] = selections[dimension].key; });
            const request = $.ajax({
                url: $grid.attr('data-filter-url'),
                data: query,
                dataType: 'html',
                cache: false
            });
            pending = request;
            request.done(markup => {
                if (pending !== request) return;
                const documentFragment = new window.DOMParser().parseFromString('<table>' + markup + '</table>', 'text/html');
                const body = documentFragment.getElementById('session-acquisition-grid-data');
                if (!body) {
                    failed();
                    return;
                }
                const filtered = { rows: readGridRows(body), hasMore: body.dataset.hasMore === 'true' };
                if (trafficOnly) loadedChannels.set(channel.key, filtered);
                apply(filtered.rows, filtered.hasMore);
            }).fail((_, reason) => {
                if (pending === request && reason !== 'abort') failed();
            }).always(() => {
                if (pending !== request) return;
                pending = null;
                $grid.removeAttr('aria-busy');
            });
        }

        return { filter, clearButton };
    }

    function redirectForBrowserTimeZone(input) {
        if (typeof window.Intl === 'undefined' || typeof window.Intl.DateTimeFormat !== 'function') return false;

        let timeZone;
        try {
            timeZone = new window.Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch (error) {
            return false;
        }
        if (!timeZone) return false;

        const url = new URL(window.location.href);
        const requestedZones = url.searchParams.getAll('timeZone');
        if (requestedZones.length === 0 && timeZone === input.value) return false;
        if (requestedZones.length === 1 && requestedZones[0] === timeZone) {
            // Retain the request even when the server had to fall back to UTC.
            input.value = timeZone;
            return false;
        }

        url.searchParams.set('timeZone', timeZone);
        window.location.replace(url.href);
        return true;
    }

    $(() => {
        const timeZoneInput = document.getElementById('session-acquisition-time-zone');
        if (!timeZoneInput) return;
        const timeZone = timeZoneInput.value;
        if (redirectForBrowserTimeZone(timeZoneInput)) return;

        const data = document.getElementById('session-acquisition-chart-data');
        if (!data || typeof window.Intl === 'undefined' || typeof window.Intl.NumberFormat !== 'function') return;

        const grid = renderGrid(data.dataset, timeZone);
        const filters = grid ? bindFilters(grid) : null;
        renderChannelChart(data, filters);
        document.querySelectorAll('[data-session-facet]').forEach(card => renderFacetChart(card, filters));
    });
}(jQuery, window));
