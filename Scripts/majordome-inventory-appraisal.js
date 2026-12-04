;(function ($, window, document) {
    'use strict';

    $(function () {
        const modal = document.getElementById('majordomeInventoryAppraisalModal');
        if (!modal) return;

        const $modal = $(modal);
        const form = modal.querySelector('[data-appraisal-research-form]');
        const vehicleLabel = modal.querySelector('[data-inventory-appraisal-vehicle]');
        const stockBadge = modal.querySelector('[data-inventory-appraisal-stock]');
        const inventoryPrice = modal.querySelector('[data-inventory-appraisal-inventory-price]');
        const priceAmount = modal.querySelector('[data-inventory-appraisal-price-amount]');
        const fee = Number(modal.dataset.documentaryFee);
        const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
        const localDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        const status = modal.querySelector('[data-inventory-appraisal-status]');
        const error = modal.querySelector('[data-inventory-appraisal-error]');
        const results = modal.querySelector('[data-inventory-appraisal-result]');
        const recorded = results.querySelector('[data-inventory-appraisal-recorded]');
        const recordedAt = recorded.querySelector('time');
        const research = window.majordomeAppraisalResearch;
        const market = research.createMarket(results, 'clamp(220px, 40vh, 510px)');
        let opener = null;
        let vehicleTitle = '';
        let selectedVin = '';
        let selectedStock = '';
        let savedOnly = false;
        let savedForVehicle = false;
        let onSaved;
        let findInventoryVehicle;

        function showInventoryPrice(vin) {
            const match = /^[A-HJ-NPR-Z0-9]{17}$/.test(vin) && findInventoryVehicle && findInventoryVehicle(vin);
            const price = match ? Number(match.InternetPrice) : 0;
            inventoryPrice.hidden = !Number.isFinite(price) || price <= 0 || !Number.isFinite(fee);
            priceAmount.textContent = inventoryPrice.hidden ? '' : money.format(price + fee);
        }

        function showRecordedDate(value) {
            const date = value ? new Date(value) : null;
            recorded.hidden = !date || Number.isNaN(date.getTime());
            recordedAt.dateTime = recorded.hidden ? '' : date.toISOString();
            recordedAt.textContent = recorded.hidden ? '' : localDate.format(date);
        }

        function clearResults() {
            market.clear();
            showRecordedDate();
            results.hidden = true;
            error.hidden = true;
        }

        const search = research.bindForm(form, {
            lockInputs: true,
            stockForVin: function (vin) { return vin === selectedVin ? selectedStock : ''; },
            busy: function (busy) {
                form.setAttribute('aria-busy', String(busy));
                status.textContent = busy ? 'Loading appraisal...' : '';
            },
            start: clearResults,
            input: clearResults,
            complete: function (wasSavedOnly) {
                if (!wasSavedOnly) window.majordomeAppraisalQuota?.refresh(modal, true);
            },
            error: function (message) {
                clearResults();
                error.textContent = message;
                error.hidden = false;
            },
            result: function (data, scope, demand, appraisedAtUtc) {
                if (appraisedAtUtc && selectedStock && scope.Vin === selectedVin) savedForVehicle = true;
                if (savedOnly) {
                    search.fields.miles.value = scope.Miles;
                    search.fields.zip.value = scope.Zip;
                    search.fields.radius.value = scope.Radius;
                }
                results.hidden = false;
                market.show(data, scope, demand, search.fields.vin.readOnly ? vehicleTitle : '');
                showRecordedDate(appraisedAtUtc);
            }
        });

        search.fields.vin.addEventListener('input', function () { showInventoryPrice(this.value); });

        $modal.on('shown.bs.modal', function () {
            window.majordomeAppraisalQuota?.refresh(modal);
            if (savedOnly) {
                search.loadSaved(selectedVin, selectedStock);
                return;
            }
            (search.fields.vin.readOnly ? search.fields.miles : search.fields.vin).focus();
        }).on('hide.bs.modal', search.cancel).on('hidden.bs.modal', function () {
            const trigger = savedForVehicle ? onSaved?.(selectedStock, selectedVin, opener) || opener : opener;
            if (trigger && document.contains(trigger)) trigger.focus();
            opener = null;
        });

        window.majordomeInventoryAppraisal = {
            open: function (vehicle, trigger, findByVin, options = {}) {
                search.cancel();
                form.reset();
                clearResults();
                opener = trigger;
                savedOnly = options.savedOnly === true;
                onSaved = options.onSaved;
                savedForVehicle = false;
                const fields = search.fields;
                selectedVin = String(vehicle.VIN ?? '').trim().toUpperCase();
                selectedStock = String(vehicle.Stock ?? '').trim();
                fields.vin.value = selectedVin;
                fields.vin.readOnly = /^[A-HJ-NPR-Z0-9]{17}$/.test(selectedVin);
                findInventoryVehicle = function (vin) {
                    return vin === selectedVin ? vehicle : findByVin?.(vin);
                };
                showInventoryPrice(fields.vin.value);
                if (Number.isInteger(vehicle.Mileage) && vehicle.Mileage >= 0 && vehicle.Mileage <= 2000000) {
                    fields.miles.value = vehicle.Mileage;
                }

                vehicleTitle = [vehicle.Year, vehicle.Make, vehicle.Model].filter(Boolean).join(' ');
                vehicleLabel.textContent = vehicleTitle || 'Selected vehicle';
                stockBadge.textContent = selectedStock ? 'Stock #' + selectedStock : '';
                stockBadge.hidden = !selectedStock;
                window.bootstrap.Modal.getOrCreateInstance(modal).show(trigger);
            }
        };
    });
}(jQuery, window, document));
