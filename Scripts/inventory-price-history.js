;(function ($, window) {
    "use strict";

    const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

    function price(value) {
        return Number.isFinite(value) ? money.format(value) : "Unavailable";
    }

    function create({ loadHistory, getVin, onAppraisalSaved }) {
        const $modal = $("#majordomePriceHistoryModal");
        const modal = $modal[0];
        const $vehicle = $modal.find("#majordomePriceHistoryVehicle");
        const $status = $modal.find("#majordomePriceHistoryStatus");
        const $plot = $modal.find("#majordomePriceHistoryPlot");
        const canvas = $modal.find("#majordomePriceHistoryCanvas")[0];
        const $appraisalControls = $modal.find("[data-price-history-appraisal]");
        const $switch = $modal.find("#majordomePriceHistoryAppraisal");
        const $appraisalStatus = $modal.find("#majordomePriceHistoryAppraisalStatus");
        const $appraisals = $modal.find("#majordomePriceHistoryAppraisals");
        const $appraisalGrid = $appraisals.find("[data-appraisal-grid]");
        const $dialog = $modal.find("#majordomePriceHistoryAppraisalConfirm");
        const dialog = $dialog[0];
        const $confirm = $dialog.find("#majordomePriceHistoryAppraisalConfirmSubmit");
        let active = null;
        let closing = null;
        let shown = false;

        function setStatus(message, isError = false) {
            $status.text(message)
                .toggleClass("d-none", !message)
                .toggleClass("text-danger", isError)
                .toggleClass("text-body-secondary", !isError);
        }

        function clearChart(session) {
            canvas.removeAttribute("aria-description");
            session?.chart?.destroy();
            if (session) session.chart = null;
            $plot.addClass("d-none");
        }

        function resetAppraisal(session) {
            session?.appraisalRequest?.abort();
            if (dialog?.open) dialog.close("cancel");
            $switch.prop({ checked: false, disabled: true });
            $appraisalStatus.text("");
            $appraisals.addClass("d-none");
            if ($appraisalGrid.data("add-grid")) $appraisalGrid.addGrid("destroy");
        }

        function renderChart(session) {
            if (active !== session || !shown || (session.history === null && !session.appraisals.length)) return;

            clearChart(session);
            const charts = window.gtxInventoryHistory;
            const data = charts.buildPriceHistory(session.history, undefined, session.appraisals);
            if (data) {
                $plot.removeClass("d-none");
                session.chart = charts.renderPriceHistoryChart(canvas, data);
                $plot.toggleClass("d-none", !session.chart);
            }

            if (session.historyFailed) {
                setStatus("Unable to load price history.", true);
            } else if (!data) {
                setStatus("No price changes recorded.");
            } else {
                setStatus(session.chart ? "" : "Unable to display the price chart.", !session.chart);
            }
        }

        function showAppraisals(appraisals) {
            const latest = appraisals[0];
            $appraisals.find("#majordomePriceHistoryAppraisalDate").attr("datetime", latest.appraisedAtUtc)
                .text(date.format(new Date(latest.appraisedAtUtc)));
            $appraisals.find("#majordomePriceHistoryEstimatedPrice").text(price(latest.estimatedPrice));
            $appraisals.find("#majordomePriceHistorySuggestedPrice").text(price(latest.suggestedPrice));
            $appraisals.removeClass("d-none");

            const rows = appraisals.map((entry, index) => ({ ...entry, isLatest: index === 0 }));
            if ($appraisalGrid.data("add-grid")) {
                $appraisalGrid.addGrid("setData", rows, { preserveState: true });
                return;
            }

            $appraisalGrid.addGrid({
                data: rows,
                columns: [
                    {
                        field: "appraisedAtUtc", title: "Date", cellClass: "text-nowrap",
                        sortValue: row => Date.parse(row.appraisedAtUtc),
                        template: row => $("<time>").attr("datetime", row.appraisedAtUtc)
                            .text(date.format(new Date(row.appraisedAtUtc)))[0].outerHTML
                    },
                    {
                        field: "miles", title: "Odometer", headerClass: "text-end", cellClass: "text-end",
                        template: row => row.miles.toLocaleString("en-US") + " mi"
                    },
                    {
                        field: "estimatedPrice", title: "Estimated asking price", headerClass: "text-end", cellClass: "text-end",
                        template: row => price(row.estimatedPrice)
                    },
                    {
                        field: "suggestedPrice", title: "Suggested retail", headerClass: "text-end", cellClass: "text-end fw-semibold",
                        template: row => price(row.suggestedPrice)
                    }
                ],
                tableClass: "table align-middle m-0",
                rowClass: row => row.isLatest ? "table-active" : "",
                defaultSort: [{ field: "appraisedAtUtc", dir: "desc" }],
                height: null, pageable: false, showSearch: false, filterable: false,
                selectable: false, resizable: false, exportToExcel: false, exportToPdf: false
            });
            $appraisalGrid.find(".pg-grid-table").attr("aria-label", "Saved appraisals");
            $appraisalGrid.find(".pg-grid-scroll").attr({ tabindex: "0", role: "region", "aria-labelledby": "majordomePriceHistoryAppraisalsTitle" });
        }

        function requestAppraisals(session, confirmedVin = null) {
            if (!session.canAppraise || session.appraisalRequest) return;
            const token = $modal.find("[data-price-history-token] input[name='__RequestVerificationToken']").val();
            if (!token) {
                $switch.prop("checked", false);
                $appraisalStatus.text("Refresh the page before loading an appraisal.");
                return;
            }

            $switch.prop("disabled", true);
            const requested = confirmedVin !== null;
            const latestId = session.appraisals[0]?.id;
            $appraisalStatus.text(requested ? "Requesting an appraisal..." : "Checking saved appraisals...");
            const data = { stock: session.stockKey, __RequestVerificationToken: token };
            if (requested) {
                data.requested = true;
                data.confirmedVin = confirmedVin;
                if (latestId != null) data.latestId = latestId;
            }

            const request = $.ajax({
                url: $switch.attr("data-appraisal-url"),
                method: "POST",
                data: data,
                dataType: "json",
                timeout: 155000
            });
            session.appraisalRequest = request;
            request.done(function (result) {
                if (active !== session) return;
                $appraisalStatus.text("");
                if (!Array.isArray(result?.appraisals) || !result.appraisals.length) {
                    if (requested) $appraisalStatus.text("No appraisal estimate available for this vehicle.");
                    return;
                }

                if (requested) {
                    session.trigger = onAppraisalSaved?.(session.stockKey, confirmedVin, session.trigger) ?? session.trigger;
                    if (result.appraisals[0].id === latestId) {
                        $appraisalStatus.text("Appraisal unchanged.");
                        return;
                    }
                }
                session.appraisals = result.appraisals;
                showAppraisals(session.appraisals);
                renderChart(session);
                if (requested) $appraisalStatus.text("Appraisal updated.");
            }).fail(function (xhr, status) {
                if (active === session && status !== "abort") {
                    $appraisalStatus.text(xhr.responseJSON?.message || "Unable to load the appraisal. Try again.");
                }
            }).always(function () {
                if (active !== session) return;
                session.appraisalRequest = null;
                $switch.prop({ checked: false, disabled: false });
                if (requested) window.majordomeAppraisalQuota?.refresh(modal, true);
            });
        }

        function confirmAppraisal() {
            const session = active;
            if (!session?.canAppraise || !dialog || dialog.open || session.appraisalRequest) return;
            $appraisalStatus.text("");
            const vin = String(getVin(session.stockKey) || "").trim().toUpperCase();
            if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
                $switch.prop("checked", false);
                $appraisalStatus.text("This vehicle needs a valid VIN for an appraisal.");
                return;
            }

            const confirmation = { vin: vin, ready: false };
            session.confirmation = confirmation;
            $switch.prop("disabled", true);
            dialog.returnValue = "";
            $dialog.find("#majordomePriceHistoryAppraisalConfirmVin").text(vin);
            $dialog.find("#majordomePriceHistoryAppraisalConfirmAction").text(session.appraisals.length ? "reappraised" : "appraised");
            $confirm.prop("disabled", true);
            dialog.showModal();

            Promise.resolve(window.majordomeAppraisalQuota?.refresh(dialog)).then(function () {
                if (active !== session || session.confirmation !== confirmation || !dialog.open) return;
                confirmation.ready = true;
                $confirm.prop("disabled", false);
            });
        }

        function load(session) {
            loadHistory(session.stockKey).done(function (history) {
                if (active !== session) return;
                session.history = history;
                renderChart(session);
            }).fail(function () {
                if (active !== session) return;
                session.history = [];
                session.historyFailed = true;
                renderChart(session);
            });
            if (session.canAppraise) {
                window.majordomeAppraisalQuota?.refresh(modal);
                requestAppraisals(session);
            }
        }

        $modal.on("shown.bs.modal", function () {
            shown = true;
            if (active) load(active);
        }).on("hide.bs.modal", function () {
            closing = active;
            active = null;
            shown = false;
            resetAppraisal(closing);
        }).on("hidden.bs.modal", function () {
            clearChart(closing);
            const trigger = closing?.trigger;
            closing = null;
            if (trigger?.isConnected) trigger.focus();
        });

        $switch.on("change", function () {
            if (this.checked) confirmAppraisal();
        });
        $dialog.on("keydown", function (event) {
            if (event.key === "Escape") event.stopPropagation();
        }).on("close", function () {
            const session = active;
            const confirmation = session?.confirmation;
            if (!confirmation) return;
            session.confirmation = null;
            if (this.returnValue === "appraise" && confirmation.ready) {
                requestAppraisals(session, confirmation.vin);
            } else {
                $switch.prop({ checked: false, disabled: false }).trigger("focus");
            }
        });

        function open(stockKey, vehicleLabel, trigger, allowAppraisal = true) {
            stockKey = window.gtxInventoryHistory.normalizeStockKey(stockKey);
            if (!stockKey || closing) return;

            const previous = active;
            const canAppraise = allowAppraisal && $switch.length > 0;
            active = { stockKey, trigger, canAppraise, history: null, appraisals: [] };
            resetAppraisal(previous);
            clearChart(previous);
            $vehicle.text([vehicleLabel, `Stock #${stockKey}`].filter(Boolean).join(" | "));
            $appraisalControls.toggleClass("d-none", !canAppraise);
            canvas.setAttribute("aria-label", canAppraise
                ? "Recorded retail, internet and appraisal prices by date"
                : "Recorded retail and internet prices by date");
            setStatus("Loading price history...");

            if (shown) {
                load(active);
            } else {
                window.bootstrap.Modal.getOrCreateInstance(modal).show(trigger);
            }
        }

        return { open: open };
    }

    window.gtxPriceHistory = { create: create };
}(jQuery, window));
