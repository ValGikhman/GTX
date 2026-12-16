;(function ($, window) {
    'use strict';

    const dayMilliseconds = 24 * 60 * 60 * 1000;
    const chartColors = ['#0d6efd', '#198754', '#fd7e14', '#6f42c1', '#dc3545', '#0d91aa', '#64748b', '#a6552b', '#d63384'];
    const sourceSignals = new Map([
        ['gclid', 'Google Ads click ID (GCLID)'], ['gbraid', 'Google Ads click ID (GBRAID)'], ['wbraid', 'Google Ads click ID (WBRAID)'],
        ['ttclid', 'TikTok Ads click ID'], ['msclkid', 'Microsoft Ads click ID'], ['utm', 'Campaign tags'],
        ['fbclid', 'Meta click ID'], ['referrer', 'Referring site'], ['none', 'No source information']
    ]);

    function signalLabel(evidence) {
        return sourceSignals.get(evidence) || evidence || 'No source information';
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

    function summarizeSignals(points, buckets) {
        const indexes = new Map(buckets.labels.map((label, index) => [label, index]));
        const groups = new Map();
        points.forEach(point => {
            const index = indexes.get(buckets.keyFor(point.date));
            if (index === undefined) return;
            const key = point.evidence || 'none';
            if (!groups.has(key)) groups.set(key, { label: signalLabel(key), count: 0, counts: buckets.labels.map(() => 0) });
            const group = groups.get(key);
            group.count += point.sessions;
            group.counts[index] += point.sessions;
        });
        return Array.from(groups.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    }

    function renderLegend(legend, groups, colors, formatNumber) {
        groups.forEach((group, index) => {
            const item = document.createElement('li');
            item.className = 'inventory-dashboard-legend-item mw-100';
            const swatch = document.createElement('span');
            swatch.className = 'inventory-dashboard-swatch';
            swatch.style.setProperty('--dashboard-location-color', colors[index]);
            swatch.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.className = 'text-break';
            label.textContent = group.label;
            const count = document.createElement('strong');
            count.className = 'text-nowrap';
            count.textContent = formatNumber.format(group.count);
            item.append(swatch, label, count);
            legend.appendChild(item);
        });
    }

    function renderSignalChart() {
        const data = document.getElementById('session-acquisition-chart-data');
        const canvas = document.getElementById('session-acquisition-chart');
        if (!data || !canvas) return;

        const buckets = dateBuckets(data.dataset.start, data.dataset.end);
        const groups = summarizeSignals(JSON.parse(data.textContent), buckets);
        if (!groups.length) return;

        const colors = groups.map((_, index) => chartColors[index % chartColors.length]);
        const formatNumber = new Intl.NumberFormat();
        renderLegend(document.getElementById('session-acquisition-legend'), groups, colors, formatNumber);
        if (typeof window.Chart !== 'function') return;

        const plot = document.getElementById('session-acquisition-plot');
        const picker = document.getElementById('session-acquisition-chart-picker');
        const total = groups.reduce((sum, group) => sum + group.count, 0);
        const formatShare = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
        let chart;
        let chartType = 'doughnut';

        function drawChart(type) {
            if (chart) chart.destroy();
            const radial = type === 'doughnut' || type === 'pie' || type === 'polarArea';
            plot.classList.toggle('session-acquisition-round-plot', radial);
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
                options.plugins.tooltip = {
                    callbacks: {
                        label(item) {
                            return ' ' + formatNumber.format(item.raw) + ' sessions (' + formatShare.format(item.raw / total) + ')';
                        }
                    }
                };
                if (type === 'doughnut') options.cutout = '68%';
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
                        datasets: [{ data: groups.map(group => group.count), backgroundColor: colors, borderWidth: 0 }]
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
                    datasets: groups.map((group, index) => ({
                        label: group.label,
                        data: scatter ? group.counts.map((count, bucket) => ({ x: buckets.labels[bucket], y: count })) : group.counts,
                        backgroundColor: type === 'area' ? colors[index] + '38' : colors[index],
                        borderColor: colors[index],
                        fill: type === 'area',
                        stepped: type === 'stepped',
                        pointRadius: !scatter && buckets.labels.length > 31 ? 0 : 3
                    }))
                },
                options
            });
        }

        $(picker).on('click', '[data-session-chart-type]', function () {
            picker.querySelectorAll('[data-session-chart-type]').forEach(option => {
                option.classList.toggle('active', option === this);
                option.setAttribute('aria-pressed', option === this ? 'true' : 'false');
            });
            const trigger = picker.querySelector('#session-acquisition-chart-type');
            trigger.querySelector('[data-session-chart-label]').textContent = this.dataset.sessionChartLabel;
            trigger.querySelector('[data-session-chart-icon]').className = 'bi ' + this.dataset.sessionChartIcon;
            chartType = this.dataset.sessionChartType;
            drawChart(chartType);
        });
        drawChart(chartType);
        if (typeof window.MutationObserver === 'function') {
            new window.MutationObserver(() => drawChart(chartType))
                .observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
        }
    }

    function bindDetails($grid) {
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
            const request = $.ajax({
                url,
                data: { eventId: panel.eventId, page },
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
            if (!item || !row) return;

            row.querySelectorAll('[data-session-detail-field]').forEach(field => {
                const key = field.dataset.sessionDetailField;
                const value = item[key];
                field.textContent = (key === 'evidence' ? signalLabel(value) : value) || '-';
            });
            expanded = {
                button: this,
                row,
                eventId: item.eventId,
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

    function renderGrid() {
        const data = document.getElementById('session-acquisition-grid-data');
        if (!data || typeof $.fn.addGrid !== 'function') return;

        const columns = [
            { field: 'detailId', title: '', width: 42, sortable: false, resizable: false, reorderable: false,
                cellClass: 'inventory-dashboard-expand-cell', template: '#session-acquisition-expand-template' },
            { field: 'date', title: 'Date (UTC)', width: 110 },
            { field: 'source', title: 'Source', width: 110 },
            { field: 'medium', title: 'Medium', width: 94 },
            { field: 'landingPage', title: 'Landing page', width: 170 },
            { field: 'sessions', title: 'Sessions', width: 96, sortField: 'sessionCount', cellClass: 'text-end' }
        ];
        columns.forEach(column => {
            if (column.sortable === false) return;
            column.titleHtml = '<button type="button" class="session-acquisition-sort btn p-0 border-0 text-reset">' + column.title + '</button>';
        });
        const fields = ['date', 'source', 'medium', 'campaign', 'campaignId', 'landingPage', 'evidence', 'sessions'];
        const rows = Array.from(data.rows, (row, index) => {
            const item = {
                detailId: 'session-acquisition-detail-' + index,
                eventId: row.dataset.eventId,
                sessionCount: Number(row.dataset.sessions)
            };
            fields.forEach((field, cellIndex) => { item[field] = row.cells[cellIndex].textContent; });
            return item;
        });

        const $grid = $('#session-acquisition-grid');
        $grid.removeClass('d-none').addGrid({
            data: rows,
            columns,
            detailTemplate: '#session-acquisition-details-template',
            detailRowId: item => item.detailId,
            detailCellClass: 'p-0',
            rowClass: 'inventory-dashboard-main-row',
            tableClass: 'table align-middle mb-0',
            pageSize: 25,
            height: null,
            defaultSort: [{ field: 'date', dir: 'desc' }, { field: 'sessions', dir: 'desc' }],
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
        bindDetails($grid);
        $(data).closest('table').remove();
    }

    $(renderSignalChart);
    $(renderGrid);
}(jQuery, window));
