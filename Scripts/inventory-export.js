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
            .toggleClass("alert-secondary", tone !== "success" && tone !== "error");
    }

    function contentType(request) {
        return normalizeContentType(request.getResponseHeader("Content-Type"));
    }

    function normalizeContentType(value) {
        return (value || "").split(";")[0].trim().toLowerCase();
    }

    function unconfirmedDeliveryError(status) {
        const detail = status ? " (HTTP " + status + ")" : "";
        return new Error("Inventory delivery could not be confirmed" + detail + ". Check the provider feed before sending again.");
    }

    function requestExport(data, download, expectedMimeType) {
        return new Promise(function (resolve, reject) {
            const request = new XMLHttpRequest();
            request.open("POST", $form.attr("action"));
            request.responseType = "blob";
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
            request.send(data);
        });
    }

    async function readExportResponse(request, download, expectedMimeType) {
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
            if (succeeded && !download && payload && payload.success === true) {
                return { message: message || "Inventory sent to the provider." };
            }
            throw new Error(message || "The inventory export could not be completed.");
        }

        if (request.status === 401 || request.status === 403 || (succeeded && mimeType === "text/html")) {
            throw new Error("Your session may have expired. Sign in again and retry the export.");
        }

        if (!download) throw unconfirmedDeliveryError(request.status);

        throw new Error("The server did not return an inventory file. Try again.");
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
            const request = await requestExport(data, download, expectedMimeType);
            const result = await readExportResponse(request, download, expectedMimeType);
            if (!download) {
                deliveryComplete = true;
                $start.addClass("d-none");
                setStatus(result.message, "success");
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
