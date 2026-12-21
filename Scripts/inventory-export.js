(function ($) {
    const $form = $("#inventoryExportForm");
    if (!$form.length) return;

    const $modal = $("#inventoryExportModal");
    const $provider = $("#inventoryExportProviderValue");
    const $destination = $("#inventoryExportDestinationValue");
    const $providerOptions = $("#inventoryExportProviderMenu .dropdown-item");
    const $destinationOptions = $("#inventoryExportDestinationMenu .dropdown-item");
    const $delivery = $destinationOptions.filter('[value="Provider"]');
    const $fileName = $("#inventoryExportFileName");
    const $controls = $modal.find("button").not($delivery);
    const $progress = $("#inventoryExportProgress");
    const $track = $("#inventoryExportTrack");
    const $bar = $("#inventoryExportBar");
    const $status = $("#inventoryExportStatus");
    const $percent = $("#inventoryExportPercent");
    const $start = $("#inventoryExportStart");
    const $saveAs = $("#inventoryExportSaveAs");
    const $close = $modal.find('.modal-footer [data-bs-dismiss="modal"]');
    const deliveryStatusUrl = $form.attr("data-delivery-status-url");
    let busy = false;
    let preparedFile = null;
    let deliveryComplete = false;

    function canSaveAs() {
        return typeof window.showSaveFilePicker === "function";
    }

    function selectedOption($options, value) {
        return $options.filter(function () { return this.value === value; });
    }

    function deliveryAvailable() {
        return selectedOption($providerOptions, $provider.val()).attr("data-delivery-available") === "true";
    }

    function syncPicker($options, $selected, label) {
        $options.not($selected).removeClass("active").attr("aria-pressed", "false");
        $selected.addClass("active").attr("aria-pressed", "true");
        $(label).text($selected.find("strong").text());
    }

    function bindPicker(toggle, $input, $options) {
        const button = document.getElementById(toggle);
        $options.on("click", function () {
            if (busy || this.disabled) return;

            window.bootstrap?.Dropdown?.getInstance(button)?.hide();
            button.focus({ preventScroll: true });
            if ($input.val() === this.value) return;

            $input.val(this.value);
            refreshOptions();
        });
    }

    function refreshOptions() {
        const $option = selectedOption($providerOptions, $provider.val());
        const canDeliver = deliveryAvailable();
        $delivery.prop("disabled", !canDeliver);
        if (!canDeliver && $destination.val() === "Provider") $destination.val("Download");
        syncPicker($providerOptions, $option, "#inventoryExportProviderLabel");
        syncPicker($destinationOptions, selectedOption($destinationOptions, $destination.val()), "#inventoryExportDestinationLabel");

        const download = $destination.val() === "Download";
        $fileName.text($option.attr("data-file-name"));
        $("#inventoryExportStartLabel").text(download ? "Export" : "Send to " + $option.find("strong").text());
        $("#inventoryExportSetupHint").toggleClass("d-none", canDeliver);
        const downloadHint = canSaveAs()
            ? "After exporting, use Save As to choose where the file goes on this PC."
            : "Your browser will save the file to its configured download location.";
        $("#inventoryExportDestinationHint").text(download ? downloadHint : "");
        preparedFile = null;
        deliveryComplete = false;
        $start.removeClass("d-none");
        $saveAs.addClass("d-none");
        $progress.addClass("d-none");
    }

    function setBusy(isBusy) {
        busy = isBusy;
        $controls.prop("disabled", isBusy);
        $delivery.prop("disabled", isBusy || !deliveryAvailable());
    }

    function setProgress(value) {
        const indeterminate = value === null;
        if (indeterminate) {
            $track.removeAttr("aria-valuenow");
        } else {
            $track.attr("aria-valuenow", value);
        }
        $bar.css("width", (indeterminate ? 100 : value) + "%")
            .toggleClass("progress-bar-striped progress-bar-animated", indeterminate);
        $percent.text(indeterminate ? "" : value + "%");
    }

    function setStatus(message, tone) {
        $status.text(message);
        $progress.toggleClass("alert-success", tone === "success")
            .toggleClass("alert-danger", tone === "error")
            .toggleClass("alert-warning", tone === "warning")
            .toggleClass("alert-secondary", tone !== "success" && tone !== "error" && tone !== "warning");
        $bar.toggleClass("bg-warning", tone === "warning");
    }

    function contentType(request) {
        return normalizeContentType(request.getResponseHeader("Content-Type"));
    }

    function normalizeContentType(value) {
        return (value || "").split(";")[0].trim().toLowerCase();
    }

    function deliveryReceipt(payload) {
        const verificationWarning = payload.verificationWarning === true;
        const fallbackMessage = verificationWarning
            ? "The provider accepted the inventory. GTX could not verify the published file."
            : "Inventory sent to the provider.";
        return {
            message: typeof payload.message === "string" && payload.message ? payload.message : fallbackMessage,
            verificationWarning: verificationWarning
        };
    }

    function unconfirmedDeliveryError(status) {
        const detail = status ? " (HTTP " + status + ")" : "";
        const error = new Error("Inventory delivery could not be confirmed" + detail + ". Check the provider feed before sending again.");
        error.checkDelivery = !status || status === 408 || status >= 500 || (status >= 200 && status < 300);
        return error;
    }

    function requestExport(data, download, expectedMimeType, deliveryId) {
        return new Promise(function (resolve, reject) {
            const request = new XMLHttpRequest();
            request.open("POST", $form.attr("action"));
            request.responseType = "blob";
            if (deliveryId) request.timeout = 30000;
            request.setRequestHeader("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
            request.setRequestHeader("X-Requested-With", "XMLHttpRequest");
            request.addEventListener("progress", function (event) {
                if (!download || request.status !== 200 || contentType(request) !== expectedMimeType) return;

                setStatus("Downloading inventory file...");
                if (event.lengthComputable && event.total > 0) {
                    setProgress(Math.min(99, Math.floor(event.loaded * 100 / event.total)));
                }
            });
            request.addEventListener("load", function () { resolve(request); });
            request.addEventListener("error", function () {
                reject(download ? new Error("Could not reach the inventory export service.") : unconfirmedDeliveryError(request.status));
            });
            request.addEventListener("timeout", function () { reject(unconfirmedDeliveryError(request.status)); });
            request.send(data);
        });
    }

    async function readExportResponse(request, download, expectedMimeType, canCheckReceipt) {
        const mimeType = contentType(request);
        const succeeded = request.status >= 200 && request.status < 300;
        const name = request.getResponseHeader("X-Inventory-Export-FileName");
        const disposition = request.getResponseHeader("Content-Disposition") || "";
        if (succeeded && download && expectedMimeType && mimeType === expectedMimeType && /^attachment\b/i.test(disposition) &&
            request.response && name && name !== "." && name !== ".." && !/[\\/:*?"<>|\x00-\x1f]/.test(name)) {
            return { name: name, file: request.response };
        }

        if (mimeType === "application/json" && request.response) {
            const payload = await request.response.text().then(JSON.parse).catch(function () { return null; });
            const message = payload && typeof payload.message === "string" ? payload.message : "";
            if (!download) {
                if (succeeded && payload?.pending === true) return { pending: true };
                if (succeeded && payload?.success === true) return deliveryReceipt(payload);
                if (!payload || (canCheckReceipt && payload.success !== false)) throw unconfirmedDeliveryError(request.status);
            }
            throw new Error(message || "The inventory export could not be completed.");
        }

        if (request.status === 401 || request.status === 403 || (succeeded && mimeType === "text/html")) {
            throw new Error("Your session may have expired. Sign in again and retry the export.");
        }

        if (!download) throw unconfirmedDeliveryError(request.status);

        throw new Error("The server did not return an inventory file. Try again.");
    }

    async function waitForDelivery(data, failure) {
        const deadline = Date.now() + 150000;
        let missingSince = null;
        setStatus("Waiting for the inventory delivery receipt...");
        while (Date.now() < deadline) {
            let result;
            try {
                result = await $.ajax({ url: deliveryStatusUrl, method: "POST", data: data, dataType: "json", timeout: 7000 });
            } catch (request) {
                if (request.status === 401 || request.status === 403 ||
                    (request.status === 200 && contentType(request) === "text/html")) {
                    throw new Error("Sign in again to check the inventory delivery. Check the provider feed before sending again.");
                }
            }

            if (result?.success === true) return deliveryReceipt(result);
            if (result?.success === false) throw new Error(result.message || failure.message);
            if (result?.missing === true) {
                if (missingSince === null) missingSince = Date.now();
                if (Date.now() - missingSince >= 12000) break;
            } else if (result?.pending === true) {
                missingSince = null;
                if (typeof result.message === "string" && result.message) setStatus(result.message);
            }
            await new Promise(function (resolve) { window.setTimeout(resolve, 2000); });
        }
        throw failure;
    }

    async function exportResult(data, download, expectedMimeType) {
        const deliveryId = !download && deliveryStatusUrl && window.crypto?.getRandomValues
            ? Array.from(window.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("")
            : null;
        if (deliveryId) data += "&deliveryId=" + deliveryId;

        let result;
        try {
            const request = await requestExport(data, download, expectedMimeType, deliveryId);
            result = await readExportResponse(request, download, expectedMimeType, !!deliveryId);
        } catch (error) {
            if (!deliveryId || !error.checkDelivery) throw error;
            return waitForDelivery(data, error);
        }
        if (!result.pending) return result;
        const failure = unconfirmedDeliveryError(0);
        if (!deliveryId) throw failure;
        return waitForDelivery(data, failure);
    }

    async function writeFile(handle, data) {
        const writer = await handle.createWritable();
        try {
            await writer.write(data);
            await writer.close();
        } catch (error) {
            await writer.abort().catch(function () { });
            throw error;
        }
    }

    function startDownload(name, data) {
        const url = window.URL.createObjectURL(data);
        const link = document.createElement("a");
        link.hidden = true;
        link.href = url;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(function () { window.URL.revokeObjectURL(url); }, 60000);
    }

    function downloadFile(file) {
        startDownload(file.name, file.file);
        setStatus("Download started for " + file.name + ".", "success");
        setProgress(100);
    }

    bindPicker("inventoryExportProvider", $provider, $providerOptions);
    bindPicker("inventoryExportDestination", $destination, $destinationOptions);
    $modal.on("hide.bs.modal", function (event) {
        if (busy) event.preventDefault();
    });
    $modal.on("hidden.bs.modal", refreshOptions);
    $saveAs.on("click", async function () {
        if (busy || !preparedFile) return;

        const file = preparedFile;
        setBusy(true);
        try {
            const handle = await window.showSaveFilePicker({
                id: "inventory-export-file",
                suggestedName: file.name,
                startIn: "downloads"
            });
            setStatus("Saving " + handle.name + "...");
            setProgress(null);
            await writeFile(handle, file.file);
            setStatus("Saved " + handle.name + ".", "success");
            setProgress(100);
        } catch (error) {
            if (error.name === "AbortError") {
                setStatus("Save canceled. The export is ready to save.");
            } else {
                setStatus("Could not save to that location. Use Save As to choose a different folder.", "error");
            }
            setProgress(100);
        } finally {
            setBusy(false);
        }
    });
    $form.on("submit", async function (event) {
        event.preventDefault();
        if (busy || preparedFile || deliveryComplete) return;

        const data = $form.serialize();
        const download = $destination.val() === "Download";
        const $option = selectedOption($providerOptions, $provider.val());
        const providerName = $option.find("strong").text();
        const expectedMimeType = normalizeContentType($option.attr("data-content-type"));
        setBusy(true);
        $progress.removeClass("d-none");

        try {
            setProgress(null);
            setStatus(download ? "Preparing inventory file..." : "Preparing, sending, and verifying inventory for " + providerName + "...");
            const result = await exportResult(data, download, expectedMimeType);
            if (!download) {
                deliveryComplete = true;
                $start.addClass("d-none");
                setStatus(result.message, result.verificationWarning ? "warning" : "success");
                setProgress(100);
                return;
            }
            $fileName.text(result.name);
            if (!canSaveAs()) {
                downloadFile(result);
                return;
            }
            preparedFile = result;
            $start.addClass("d-none");
            $saveAs.removeClass("d-none");
            setStatus("Ready to save " + result.name + ".", "success");
            setProgress(100);
        } catch (error) {
            setStatus(error.message || "The inventory export could not be completed.", "error");
            setProgress(0);
        } finally {
            setBusy(false);
            if (preparedFile) $saveAs.trigger("focus");
            else if (deliveryComplete) $close.trigger("focus");
        }
    });

    refreshOptions();
})(jQuery);
