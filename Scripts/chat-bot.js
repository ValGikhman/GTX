(function ($, window, document) {
    "use strict";

    $(function () {
        var $widget = $("#gtxChatWidget");
        if (!$widget.length) return;

        var $launcher = $widget.find(".gtx-chat-launcher");
        var $panel = $widget.find("#gtxChatPanel");
        var $messages = $widget.find("[data-chat-messages]");
        var $chatForm = $widget.find("[data-chat-form]");
        var $message = $widget.find("#gtxChatMessage");
        var $crewComposer = $widget.find("[data-chat-crew-compose]");
        var $crewOpenButton = $widget.find("[data-chat-crew-open]");
        var $crewDraft = $crewComposer.find("textarea");
        var $crewFeedback = $crewComposer.find("[data-chat-crew-feedback]");
        var crewStorageKey = "gtx-chat-crew-v1";
        var crewRole = String($widget.attr("data-crew-role") || "");
        var crewSeenKey = "gtx-chat-crew-notices-v1-" + crewRole;
        var crewState = null;
        var crewPollTimer = null;
        var crewPollRequest = null;
        var $commandGuide = $widget.find("#gtxChatCommandGuide");
        var $commandGuideButton = $widget.find("[data-chat-help]");
        var $lead = $widget.find("[data-chat-lead]");
        var $leadForm = $widget.find("[data-chat-lead-form]");
        var $leadFeedback = $widget.find("[data-chat-lead-feedback]");
        var $salesperson = $leadForm.find("[name='EmployerId']");
        var $vinReportModal = $("#gtxChatVinReportModal");
        var $vinReportBody = $vinReportModal.find("[data-chat-vin-body]");
        var $vinReportTitle = $vinReportModal.find("[data-chat-vin-title]");
        var vinReportReturnFocus = null;
        var chatStorageKey = "gtx-chat-session-v1";
        var requestHistoryStorageKey = "gtx-chat-request-history-v1";
        var chatStorageLifetime = 60 * 60 * 1000;
        var maximumStoredMessages = 40;
        var maximumStoredRequests = 20;
        var marketTabSequence = 0;
        var responseId = null;
        var sending = false;
        var salespeopleLoaded = false;
        var salespeopleRequest = null;
        var salespeople = [];
        var greetingRequested = false;
        var greetingRequestVersion = 0;
        var conversation = [];
        var requestHistory = loadRequestHistory();
        var requestHistoryIndex = -1;
        var requestHistoryDraft = "";
        var applyingRequestHistory = false;

        (function initializePosition() {
            var positionKey = "gtx-chat-corner-v1";
            var corner = "bottom-right";
            var drag = null;
            var suppressClick = false;
            var $handles = $launcher.add($widget.find(".gtx-chat-header"));

            function anchor(nextCorner, persist) {
                corner = nextCorner;
                $widget.attr("data-chat-corner", corner).removeClass("is-dragging")
                    .css({ left: "", top: "", right: "", bottom: "" });
                if (persist) {
                    try {
                        window.localStorage.setItem(positionKey, corner);
                    } catch (_) {
                        // Keep movement available when browser storage is blocked.
                    }
                }
            }

            try {
                var savedCorner = window.localStorage.getItem(positionKey);
                if (/^(top|bottom)-(left|right)$/.test(savedCorner || "")) corner = savedCorner;
            } catch (_) { /* Use the default corner when storage is unavailable. */ }
            anchor(corner, false);

            $handles.on("pointerdown", function (event) {
                var pointer = event.originalEvent;
                if (drag || pointer.isPrimary === false || pointer.button !== 0) return;
                if ($(event.target).closest("button, a, input, select, textarea").not($launcher).length) return;
                var rect = $widget[0].getBoundingClientRect();
                suppressClick = false;
                drag = {
                    id: pointer.pointerId, handle: this,
                    x: pointer.clientX, y: pointer.clientY,
                    left: rect.left, top: rect.top, moved: false
                };
                this.setPointerCapture(pointer.pointerId);
            });

            $handles.on("pointermove", function (event) {
                var pointer = event.originalEvent;
                if (!drag || pointer.pointerId !== drag.id) return;
                var dx = pointer.clientX - drag.x;
                var dy = pointer.clientY - drag.y;
                if (!drag.moved && dx * dx + dy * dy < 36) return;
                drag.moved = true;
                event.preventDefault();
                var rect = $widget[0].getBoundingClientRect();
                $widget.addClass("is-dragging").css({
                    left: Math.max(0, Math.min(window.innerWidth - rect.width, drag.left + dx)),
                    top: Math.max(0, Math.min(window.innerHeight - rect.height, drag.top + dy)),
                    right: "auto", bottom: "auto"
                });
            });

            function finishDrag(event) {
                var pointer = event && event.originalEvent;
                if (!drag || (pointer && pointer.pointerId !== drag.id)) return;
                var finished = drag;
                drag = null;
                if (finished.moved) {
                    suppressClick = true;
                    var rect = $widget[0].getBoundingClientRect();
                    var nextCorner = event && event.type === "pointerup"
                        ? (rect.top + rect.height / 2 < window.innerHeight / 2 ? "top" : "bottom")
                            + "-" + (rect.left + rect.width / 2 < window.innerWidth / 2 ? "left" : "right")
                        : corner;
                    anchor(nextCorner, true);
                    window.setTimeout(function () { suppressClick = false; }, 0);
                }
                if (finished.handle.hasPointerCapture(finished.id)) finished.handle.releasePointerCapture(finished.id);
            }

            $handles.on("pointerup pointercancel lostpointercapture", finishDrag);
            $(window).on("blur.gtxChatPosition resize.gtxChatPosition", function () { finishDrag(); });
            // Capture the synthetic click after dragging before the launcher opens the chat.
            $widget[0].addEventListener("click", function (event) {
                if (!suppressClick) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                suppressClick = false;
            }, true);

            $handles.on("keydown", function (event) {
                if (event.target !== this || !event.altKey || drag) return;
                var parts = corner.split("-");
                if (event.key === "ArrowLeft") parts[1] = "left";
                else if (event.key === "ArrowRight") parts[1] = "right";
                else if (event.key === "ArrowUp") parts[0] = "top";
                else if (event.key === "ArrowDown") parts[0] = "bottom";
                else return;
                event.preventDefault();
                anchor(parts.join("-"), true);
            });
        })();

        function loadRequestHistory() {
            try {
                var stored = JSON.parse(window.sessionStorage.getItem(requestHistoryStorageKey) || "[]");
                if (!Array.isArray(stored)) return [];

                return $.map(stored.slice(-maximumStoredRequests), function (item) {
                    var value = $.trim(String(item || ""));
                    return value && value.length <= 800 ? value : null;
                });
            } catch (_) {
                return [];
            }
        }

        function rememberRequest(text) {
            requestHistory.push(text);
            requestHistory = requestHistory.slice(-maximumStoredRequests);
            requestHistoryIndex = -1;
            requestHistoryDraft = "";

            try {
                window.sessionStorage.setItem(requestHistoryStorageKey, JSON.stringify(requestHistory));
            } catch (_) {
                // History remains available in memory when session storage is unavailable.
            }
        }

        function showRequestHistoryValue(value) {
            applyingRequestHistory = true;
            $message.val(value).trigger("input");
            applyingRequestHistory = false;

            var input = $message.get(0);
            if (input && typeof input.setSelectionRange === "function") {
                input.setSelectionRange(input.value.length, input.value.length);
            }
        }

        function moveThroughRequestHistory(direction) {
            if (!requestHistory.length) return;

            if (requestHistoryIndex === -1) {
                requestHistoryDraft = $message.val();
                requestHistoryIndex = direction < 0 ? requestHistory.length - 1 : 0;
                showRequestHistoryValue(requestHistory[requestHistoryIndex]);
                return;
            }

            requestHistoryIndex += direction;
            if (requestHistoryIndex < 0 || requestHistoryIndex >= requestHistory.length) {
                requestHistoryIndex = -1;
                showRequestHistoryValue(requestHistoryDraft);
                return;
            }

            showRequestHistoryValue(requestHistory[requestHistoryIndex]);
        }

        function removeStoredChat() {
            try {
                window.sessionStorage.removeItem(chatStorageKey);
            } catch (_) {
                // Storage can be unavailable in strict privacy modes.
            }
        }

        function saveChat() {
            try {
                window.sessionStorage.setItem(chatStorageKey, JSON.stringify({
                    savedAt: Date.now(),
                    responseId: responseId,
                    isOpen: !$panel.prop("hidden"),
                    messages: conversation.slice(-maximumStoredMessages)
                }));
            } catch (_) {
                // Keep the chatbot usable when storage is unavailable or full.
            }
        }

        function loadStoredChat() {
            try {
                var raw = window.sessionStorage.getItem(chatStorageKey);
                if (!raw) return null;

                var state = JSON.parse(raw);
                if (!state || !state.savedAt || Date.now() - Number(state.savedAt) > chatStorageLifetime) {
                    removeStoredChat();
                    return null;
                }

                var messages = Array.isArray(state.messages) ? state.messages.slice(-maximumStoredMessages) : [];
                state.messages = $.map(messages, function (item) {
                    if (!item || (item.role !== "assistant" && item.role !== "user")) return null;
                    var extraClass = /^(is-error|is-warning)$/.test(item.extraClass || "") ? item.extraClass : "";
                    return {
                        role: item.role,
                        text: String(item.text || ""),
                        extraClass: extraClass,
                        vehicles: Array.isArray(item.vehicles) ? item.vehicles.slice(0, 5) : [],
                        totalMatches: item.totalMatches == null ? null : Number(item.totalMatches),
                        inventoryUrl: /^\/Inventory\/All\?/i.test(item.inventoryUrl || "") ? item.inventoryUrl : null
                    };
                });
                state.responseId = /^resp_[A-Za-z0-9_-]+$/.test(state.responseId || "") ? state.responseId : null;
                state.isOpen = state.isOpen === true;
                return state;
            } catch (_) {
                removeStoredChat();
                return null;
            }
        }

        function revealChatPanel() {
            $panel.prop("hidden", false);
            $launcher.attr("aria-expanded", "true").addClass("d-none");
        }

        function openChat() {
            revealChatPanel();
            requestGreeting();
            saveChat();
            window.setTimeout(function () { $message.trigger("focus"); }, 50);
        }

        function closeChat() {
            closeCommandGuide(false);
            closeCrewComposer(false);
            $panel.prop("hidden", true);
            $launcher.attr("aria-expanded", "false").removeClass("d-none").trigger("focus");
            saveChat();
        }

        function openCommandGuide() {
            $commandGuide.prop("hidden", false);
            $commandGuideButton.attr("aria-expanded", "true");
            $commandGuide.find("[data-chat-help-close]").trigger("focus");
        }

        function closeCommandGuide(restoreFocus) {
            $commandGuide.prop("hidden", true);
            $commandGuideButton.attr("aria-expanded", "false");
            if (restoreFocus !== false) $commandGuideButton.trigger("focus");
        }

        function scrollMessages() {
            var element = $messages.get(0);
            if (element) element.scrollTop = element.scrollHeight;
        }

        function appendLinkedText($container, value) {
            var text = String(value || "");
            var expression = /(https?:\/\/[^\s]+)/g;
            var lastIndex = 0;
            var match;
            while ((match = expression.exec(text)) !== null) {
                $container.append(document.createTextNode(text.substring(lastIndex, match.index)));
                var cleanUrl = match[0].replace(/[),.;]+$/, "");
                var trailing = match[0].substring(cleanUrl.length);
                $("<a>", { href: cleanUrl, target: "_blank", rel: "noopener", text: "View vehicle" }).appendTo($container);
                if (trailing) $container.append(document.createTextNode(trailing));
                lastIndex = expression.lastIndex;
            }
            $container.append(document.createTextNode(text.substring(lastIndex)));
        }

        function appendRichText($container, value) {
            var text = String(value || "");
            var expression = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s]+)/g;
            var lastIndex = 0;
            var match;

            while ((match = expression.exec(text)) !== null) {
                $container.append(document.createTextNode(text.substring(lastIndex, match.index)));

                if (match[1]) {
                    $("<strong>", { text: match[1] }).appendTo($container);
                } else {
                    var url = match[3] || match[4];
                    var cleanUrl = url.replace(/[),.;]+$/, "");
                    var label = match[2] || "View vehicle";
                    var $link = $("<a>", {
                        "class": "gtx-chat-vehicle-link",
                        href: cleanUrl,
                        target: "_blank",
                        rel: "noopener",
                        title: label
                    }).appendTo($container);
                    $("<i>", { "class": "bi bi-car-front-fill", "aria-hidden": "true" }).appendTo($link);
                    $("<span>", { text: label }).appendTo($link);
                }

                lastIndex = expression.lastIndex;
            }

            $container.append(document.createTextNode(text.substring(lastIndex)));
        }

        function appendAssistantText($container, value) {
            var lines = String(value || "").replace(/\r\n/g, "\n").split("\n");
            var $vehicleCard = null;
            var hasVehicleCards = false;

            $.each(lines, function (_, rawLine) {
                var line = $.trim(rawLine);
                if (!line) {
                    $vehicleCard = null;
                    return;
                }

                var vehicleHeading = line.match(/^(?:\d+\.\s*)?(\*\*.+?\*\*)(?:\s+(?:is|with)\b.*)?[:.]?$/i);
                var vehicleTitle = vehicleHeading && vehicleHeading[1];
                if (!vehicleTitle) {
                    var proseHeading = line.match(/^we (?:have|found)(?:\s+an?)?\s+((?:19|20)\d{2}\s+.*?)(?=\s+with\s+\d+\s+cyl|\s+available|[:.]?$)/i);
                    vehicleTitle = proseHeading && proseHeading[1];
                }

                if (vehicleTitle) {
                    $vehicleCard = $("<section>", { "class": "gtx-chat-vehicle-card" });
                    var $heading = $("<div>", { "class": "gtx-chat-vehicle-title" }).appendTo($vehicleCard);
                    appendRichText($heading, vehicleTitle);
                    $container.append($vehicleCard);
                    hasVehicleCards = true;
                    return;
                }

                if ($vehicleCard && /^[-\u2022]\s*/.test(line)) {
                    var detail = line.replace(/^[-\u2022]\s*/, "");
                    var detailClass = /^price\s*:/i.test(detail) ? " is-price" : "";
                    var $detail = $("<div>", { "class": "gtx-chat-vehicle-detail" + detailClass }).appendTo($vehicleCard);
                    appendRichText($detail, detail);
                    return;
                }

                $vehicleCard = null;
                var $copy = $("<div>", { "class": "gtx-chat-copy" }).appendTo($container);
                appendRichText($copy, line);
            });

            if (hasVehicleCards) $container.addClass("has-vehicle-results");
        }

        function resultValue(vehicle, pascalName, camelName) {
            if (!vehicle) return null;
            return vehicle[pascalName] != null ? vehicle[pascalName] : vehicle[camelName];
        }

        function formatWholeNumber(value) {
            var number = Number(value || 0);
            return number.toLocaleString("en-US", { maximumFractionDigits: 0 });
        }

        function appendVehicleDetail($card, iconClass, label, value, isPrice) {
            var $detail = $("<div>", { "class": "gtx-chat-vehicle-detail" + (isPrice ? " is-price" : "") }).appendTo($card);
            $("<i>", { "class": "bi " + iconClass, "aria-hidden": "true" }).appendTo($detail);
            $("<span>", { "class": "gtx-chat-vehicle-detail-label", text: label + ":" }).appendTo($detail);
            $("<span>", { text: value }).appendTo($detail);
        }

        function appendStructuredVehicles($container, introText, vehicles, totalMatches, inventoryUrl) {
            var total = Number(totalMatches);
            if (!Number.isFinite(total)) total = vehicles.length;

            var intro = $.trim(String(introText || ""));
            if (intro) $("<div>", { "class": "gtx-chat-copy", text: intro }).appendTo($container);

            $.each(vehicles, function (_, vehicle) {
                var title = resultValue(vehicle, "Title", "title") || "Vehicle";
                var stock = resultValue(vehicle, "Stock", "stock");
                var mileage = resultValue(vehicle, "Mileage", "mileage");
                var cylinders = Number(resultValue(vehicle, "Cylinders", "cylinders") || 0);
                var advertisedPrice = resultValue(vehicle, "AdvertisedPrice", "advertisedPrice");
                var documentaryFee = resultValue(vehicle, "DocumentaryFee", "documentaryFee");
                var totalPrice = resultValue(vehicle, "PriceWithDocumentaryFee", "priceWithDocumentaryFee");
                var url = resultValue(vehicle, "Url", "url");
                var $card = $("<section>", { "class": "gtx-chat-vehicle-card" }).appendTo($container);

                $("<div>", { "class": "gtx-chat-vehicle-title", text: title }).appendTo($card);
                if (stock) appendVehicleDetail($card, "bi-hash", "Stock", stock, false);
                appendVehicleDetail($card, "bi-speedometer2", "Mileage", formatWholeNumber(mileage) + " miles", false);
                if (cylinders > 0) appendVehicleDetail($card, "bi-gear-wide-connected", "Engine", cylinders + " cylinders", false);
                appendVehicleDetail(
                    $card,
                    "bi-receipt",
                    "Price",
                    "$" + formatWholeNumber(advertisedPrice) + " + $" + formatWholeNumber(documentaryFee)
                        + " documentary fee = $" + formatWholeNumber(totalPrice),
                    true);

                if (url && /^https?:\/\//i.test(url)) {
                    var $link = $("<a>", {
                        "class": "gtx-chat-vehicle-link",
                        href: url,
                        target: "_blank",
                        rel: "noopener",
                        title: "View details for " + title
                    }).appendTo($card);
                    $("<i>", { "class": "bi bi-car-front-fill", "aria-hidden": "true" }).appendTo($link);
                    $("<span>", { text: "View Details" }).appendTo($link);
                }
            });

            if (total > 0 && /^\/Inventory\/All\?/i.test(inventoryUrl || "")) {
                var $allLink = $("<a>", {
                    "class": "gtx-chat-inventory-link",
                    href: inventoryUrl,
                    title: "View all " + formatWholeNumber(total) + " matching vehicles"
                }).appendTo($container);
                $("<i>", { "class": "bi bi-grid-3x3-gap-fill", "aria-hidden": "true" }).appendTo($allLink);
                $("<span>", { text: "View all " + formatWholeNumber(total) + " matching vehicles" }).appendTo($allLink);
            }

            $container.addClass("has-vehicle-results");
        }

        function appendMarketSource($parent, source) {
            var isCarGurus = source === "CG";
            var name = isCarGurus ? "CarGurus" : "MarketCheck";
            $("<span>", {
                "class": "bot-market-source " + (isCarGurus ? "is-cg" : "is-mc"),
                text: isCarGurus ? "CG" : "MC",
                title: name,
                "aria-label": name
            }).appendTo($parent);
        }

        function appendMarketTabs($card, groups) {
            var prefix = "gtx-market-" + (++marketTabSequence);
            var $tabList = $("<div>", {
                "class": "bot-market-tabs",
                role: "tablist",
                "aria-label": "Listing sources"
            }).appendTo($card);
            var tabs = [];

            function activate(index, focus) {
                tabs.forEach(function (entry, tabIndex) {
                    var active = index === tabIndex;
                    entry.tab.attr({ "aria-selected": String(active), tabindex: active ? 0 : -1 });
                    entry.panel.prop("hidden", !active);
                });
                if (focus) tabs[index].tab.trigger("focus");
            }

            groups.forEach(function (group, index) {
                var tabId = prefix + "-tab-" + index;
                var panelId = prefix + "-panel-" + index;
                var $tab = $("<button>", {
                    type: "button",
                    id: tabId,
                    role: "tab",
                    "aria-controls": panelId,
                    text: group.Name
                }).appendTo($tabList);
                var $source = $("<div>", {
                    id: panelId,
                    role: "tabpanel",
                    tabindex: 0,
                    "aria-labelledby": tabId
                }).appendTo($card);
                tabs.push({ tab: $tab, panel: $source });
                $tab.on("click", function () { activate(index, false); });
                $tab.on("keydown", function (event) {
                    var next = index;
                    if (event.key === "ArrowRight") next = (index + 1) % groups.length;
                    else if (event.key === "ArrowLeft") next = (index + groups.length - 1) % groups.length;
                    else if (event.key === "Home") next = 0;
                    else if (event.key === "End") next = groups.length - 1;
                    else return;
                    event.preventDefault();
                    activate(next, true);
                });

                if (group.Context) $("<p>", { "class": "bot-market-context", text: group.Context }).appendTo($source);
                if (group.Listings.length) appendMarketListings($source, group.Listings, group.Name + " listings", group.Name === "CarGurus");
                if (group.Note) $("<p>", { "class": "bot-market-note", text: group.Note }).appendTo($source);
                appendMarketView($source, group.ViewUrl);
            });

            var firstWithListings = groups.findIndex(function (group) { return group.Listings.length > 0; });
            activate(Math.max(0, firstWithListings), false);
        }

        function marketSortValue(value) {
            var numeric = String(value == null ? "" : value).replace(/[$,]/g, "").trim();
            return /^\d+(?:\.\d+)?$/.test(numeric) ? Number(numeric) : Infinity;
        }

        function appendMarketListings($parent, listings, title, sortByDistance, preserveOrder) {
            var ordered = listings.map(function (listing, index) {
                return { listing: listing, index: index, sortValue: marketSortValue(sortByDistance ? listing.Distance : listing.Ask) };
            }).sort(function (a, b) {
                return preserveOrder ? a.index - b.index : (a.sortValue - b.sortValue) || (a.index - b.index);
            });
            var showDays = listings.some(function (listing) { return listing.DaysListed != null && String(listing.DaysListed).trim() !== ""; });
            var columns = ["Vehicle", "Ask", "Miles", "Distance"];
            if (showDays) columns.push("Days listed");
            var $container = $("<div>", { "class": "bot-market-listings-wrap" }).appendTo($parent);
            if (preserveOrder) $container.addClass("is-appraisal").attr("tabindex", 0).attr("role", "region").attr("aria-label", title + " comparables");
            var $table = $("<table>", { "class": "bot-market-listings", "aria-label": title })
                .appendTo($container);
            var $head = $("<tr>").appendTo($("<thead>").appendTo($table));
            columns.forEach(function (label) {
                var $column = $("<th>", { scope: "col", text: label }).appendTo($head);
                if (!preserveOrder && label === (sortByDistance ? "Distance" : "Ask")) $column.attr("aria-sort", "ascending");
            });
            var $body = $("<tbody>").appendTo($table);
            ordered.forEach(function (item) {
                var listing = item.listing;
                var $row = $("<tr>").appendTo($body);
                var $vehicle = $("<th>", { scope: "row" }).appendTo($row);
                var title = (listing.Vehicle || "").match(/^(.+?)\s+((?:SH-AWD|AWD|FWD|RWD|4WD|xDrive\w*|sDrive\w*|4MATIC)\b.*)$/i);
                var name = title ? title[1] : listing.Vehicle;
                if (/^https:\/\/[^\s]+$/i.test(listing.Url || "")) {
                    $("<a>", { href: listing.Url, text: name, target: "_blank", rel: "noopener" }).appendTo($vehicle);
                } else {
                    $("<span>", { text: name }).appendTo($vehicle);
                }
                if (title) $("<small>", { text: title[2] }).appendTo($vehicle);
                if (preserveOrder && /^[A-HJ-NPR-Z0-9]{17}$/i.test(listing.Vin || ""))
                    $("<small>", { "class": "bot-market-listing-vin", text: listing.Vin }).appendTo($vehicle);
                $("<small>", { text: listing.Location }).appendTo($vehicle);
                var statuses = listing.Scope ? listing.Scope.split(" · ") : [];
                if (listing.IsSearchedVin) statuses.unshift("Searched VIN");
                $("<td>", { text: listing.Ask || "—" }).appendTo($row);
                $("<td>", { text: listing.Odometer || "—" }).appendTo($row);
                $("<td>", { text: listing.Distance ? listing.Distance + " mi" : "—" }).appendTo($row);
                if (showDays) $("<td>", { text: listing.DaysListed == null || String(listing.DaysListed).trim() === "" ? "—" : listing.DaysListed }).appendTo($row);
                if (statuses.length) {
                    $row.addClass("has-listing-status");
                    var $statusRow = $("<tr>", { "class": "bot-market-listing-status-row" }).appendTo($body);
                    var $statuses = $("<div>", { "class": "bot-market-listing-statuses" })
                        .appendTo($("<td>", { colspan: columns.length }).appendTo($statusRow));
                    statuses.forEach(function (status) {
                        var outsideScope = /^(Outside radius|Over mileage|Other package)$/.test(status);
                        var statusClass = status === "Within scope"
                            ? "bg-success-subtle text-success border border-success-subtle"
                            : "text-bg-" + (outsideScope ? "danger" : "warning");
                        $("<span>", { "class": "badge rounded-pill " + statusClass, text: status }).appendTo($statuses);
                    });
                }
            });
        }

        function appendMarketReply($container, reply) {
            var $card = $("<article>", { "class": "bot-market-reply" }).appendTo($container);
            var $header = $("<header>", { "class": "bot-market-header" }).appendTo($card);
            var $kicker = $("<div>", { "class": "bot-market-kicker" }).appendTo($header);
            if (reply.ListingGroups && reply.ListingGroups.length) {
                $("<span>", { text: reply.Kicker }).appendTo($kicker);
            } else if (reply.Source === "CG") {
                $("<span>", { "class": "bot-market-source is-cg px-2 shadow", text: reply.Kicker }).appendTo($kicker);
            } else {
                appendMarketSource($kicker, "MC");
                $("<span>", { text: reply.Kicker }).appendTo($kicker);
            }
            $("<h3>", { "class": "bot-market-title", text: reply.Title }).appendTo($header);
            if (reply.Context) $("<p>", { "class": "bot-market-context", text: reply.Context }).appendTo($header);

            if (reply.Metrics.length) {
                var $metrics = $("<dl>", { "class": "bot-market-metrics" }).appendTo($card);
                reply.Metrics.forEach(function (metric) {
                    var $metric = $("<div>", { "class": "bot-market-metric" }).toggleClass("is-primary", metric.IsPrimary).appendTo($metrics);
                    $("<dt>", { "class": "bot-market-label", text: metric.Label }).appendTo($metric);
                    $("<dd>", { "class": "bot-market-value", text: metric.Value }).appendTo($metric);
                });
            }

            if (reply.ListingGroups && reply.ListingGroups.length) {
                appendMarketTabs($card, reply.ListingGroups);
            } else if (reply.Listings && reply.Listings.length) {
                appendMarketListings($card, reply.Listings, reply.Title || "Retail listings", reply.Source === "CG", reply.PreserveListingOrder === true);
            }

            reply.Sections.forEach(function (section) {
                var $section = $("<section>", { "class": "bot-market-section" }).appendTo($card);
                var $title = $("<h4>", { "class": "bot-market-section-title" }).appendTo($section);
                appendMarketSource($title, section.Source);
                $("<span>", { text: section.Title }).appendTo($title);
                if (section.Context) $("<p>", { "class": "bot-market-context", text: section.Context }).appendTo($section);
                if (section.Items.length) {
                    var $list = $("<ul>", { "class": "bot-market-list" }).appendTo($section);
                    section.Items.forEach(function (item) { $("<li>", { text: item }).appendTo($list); });
                }
                if (section.Note) $("<p>", { "class": "bot-market-note", text: section.Note })
                    .toggleClass("is-multiline", section.Source === "CG").appendTo($section);
            });

            if (reply.Note) $("<p>", { "class": "bot-market-note", text: reply.Note })
                .toggleClass("is-multiline", reply.PreserveListingOrder === true).appendTo($card);
            appendMarketView($card, reply.ViewUrl);
        }

        function appendMarketView($card, url) {
            var carGurusView = /^https:\/\/www\.cargurus\.com\/search\?/.test(url || "");
            if (carGurusView || /^\/(?![\\/])/.test(url || "")) {
                var viewLabel = carGurusView ? "View on CarGurus" : "View in Appraisal";
                var $view = $("<a>", {
                    "class": "bot-market-view",
                    href: url,
                    target: "_blank",
                    rel: "noopener",
                    "aria-label": viewLabel + " (opens in a new tab)"
                }).appendTo($card);
                $("<span>", { text: carGurusView ? viewLabel : "View" }).appendTo($view);
                $("<i>", { "class": "bi bi-arrow-right", "aria-hidden": "true" }).appendTo($view);
            }
        }

        function openVinReport(report, trigger) {
            var modalElement = $vinReportModal.get(0);
            if (!modalElement || !window.bootstrap || !window.bootstrap.Modal
                || !window.gtxSecurity || typeof window.gtxSecurity.setSafeHtml !== "function") return;

            $vinReportTitle.text("VIN report · " + (resultValue(report, "Vin", "vin") || "vehicle details"));
            window.gtxSecurity.setSafeHtml($vinReportBody, resultValue(report, "Html", "html"));
            $vinReportBody.find("details.avd-style").prop("open", true);
            vinReportReturnFocus = trigger;
            var $previousBackdrops = $(".modal-backdrop");
            window.bootstrap.Modal.getOrCreateInstance(modalElement).show(trigger);
            $(".modal-backdrop").not($previousBackdrops).addClass("gtx-chat-vin-backdrop");
        }

        function clearVinReport() {
            $vinReportBody.empty();
            $vinReportTitle.text("VIN report");
            var trigger = vinReportReturnFocus;
            vinReportReturnFocus = null;
            if (trigger && document.documentElement.contains(trigger)) trigger.focus();
        }

        function appendVinDecode($container, text, report) {
            $container.addClass("has-vin-decode");
            appendAssistantText($container, text);
            $("<button>", {
                type: "button",
                "class": "btn btn-outline-primary btn-sm gtx-chat-vin-open",
                text: "View VIN report",
                "aria-haspopup": "dialog",
                "aria-controls": "gtxChatVinReportModal"
            }).on("click", function () {
                openVinReport(report, this);
            }).appendTo($container);
        }

        function addMessage(role, text, extraClass, vehicles, totalMatches, persist, inventoryUrl, marketReply, vinDecode) {
            var $item = $("<div>", { "class": "gtx-chat-message is-" + role + (extraClass ? " " + extraClass : "") });
            var reportHtml = resultValue(vinDecode, "Html", "html");
            if (role === "assistant" && typeof reportHtml === "string" && $.trim(reportHtml)) {
                appendVinDecode($item, text, vinDecode);
            } else if (role === "assistant" && marketReply && marketReply.Title) {
                appendMarketReply($item, marketReply);
            } else if (role === "assistant" && vehicles && vehicles.length) {
                appendStructuredVehicles($item, text, vehicles, totalMatches, inventoryUrl);
            } else if (role === "assistant") {
                appendAssistantText($item, text);
            } else {
                appendLinkedText($item, text);
            }
            if (extraClass === "is-thinking") {
                $("<span>", {
                    "class": "spinner-border spinner-border-sm gtx-chat-thinking-spinner",
                    "aria-hidden": "true"
                }).appendTo($item.find(".gtx-chat-copy").last());
            }
            $messages.append($item);
            scrollMessages();
            if (persist !== false && extraClass !== "is-thinking" && !vinDecode) {
                conversation.push({
                    role: role,
                    text: String(text || ""),
                    extraClass: extraClass || "",
                    vehicles: vehicles && vehicles.length ? vehicles.slice(0, 5) : [],
                    totalMatches: totalMatches == null ? null : Number(totalMatches),
                    inventoryUrl: /^\/Inventory\/All\?/i.test(inventoryUrl || "") ? inventoryUrl : null
                });
                conversation = conversation.slice(-maximumStoredMessages);
                saveChat();
            }
            return $item;
        }

        function errorMessage(xhr, fallback) {
            var body = xhr && xhr.responseJSON;
            return (body && (body.reply || body.Reply || body.message || body.Message)) || fallback;
        }

        function setSending(value) {
            sending = value;
            $chatForm.find("button, textarea").prop("disabled", value);
            $widget.find("[data-chat-prompt]").prop("disabled", value);
            $messages.attr("aria-busy", value ? "true" : "false");
        }

        function requestsContactForm(text) {
            var normalized = $.trim(text || "").toLowerCase();
            return normalized.length <= 100
                && (/\b(contact(?:s|ing)?|e-?mails?|emailing|messages?|messaging|reach|talk|speak|connect|write)\b/.test(normalized)
                    || /\bget\s+in\s+touch\b/.test(normalized));
        }

        function normalizedNavigationText(text) {
            return $.trim(String(text || "").toLowerCase().replace(/[^a-z0-9$,.]+/g, " "));
        }

        function hasNavigationVerb(text) {
            return /\b(take|go|open|navigate|send|bring|show|visit|view|reset|clear|remove)\b/.test(text);
        }

        function requestedMaximumPrice(text) {
            if (!/\b(under|below|less than|up to|maximum|max)\b/.test(text)) return null;

            var match = text.match(/\b(?:under|below|less than|up to|maximum|max)\b(?:\s+price(?:d)?)?\s*(?:of\s*)?\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|thousand)?\b/);
            if (!match) return null;

            var amount = Number(match[1].replace(/,/g, ""));
            if (match[2]) amount *= 1000;
            amount = Math.round(amount);
            return amount > 0 && amount <= 10000000 ? amount : null;
        }

        function requestedMaximumYear(text) {
            var match = text.match(/\b(?:under|before|older than)\s+(?:model year\s+|year\s+)?((?:19|20)\d{2})\b/);
            if (!match) return null;

            var exclusiveYear = Number(match[1]) - 1;
            var latestReasonableYear = new Date().getFullYear() + 2;
            return exclusiveYear >= 1886 && exclusiveYear <= latestReasonableYear ? exclusiveYear : null;
        }

        function requestedInventoryMake(text) {
            var match = text.match(/\binventory\s+(?:for|of)\s+([a-z][a-z0-9 .'-]*?)(?:\s+(?:under|before|older than|from|after|over|with)\b|$)/);
            if (!match) return null;

            var make = $.trim(match[1]
                .replace(/\b(?:black|white|silver|gr[ae]y|red|blue|green|brown|beige|gold|orange|yellow|purple|burgundy|maroon|tan|cream|bronze)\b/g, " ")
                .replace(/\b(?:cars?|vehicles?|automobiles?|autos?)\b/g, " ")
                .replace(/\s+/g, " "));
            return make && make.length <= 40 ? make : null;
        }

        function requestedInventoryColor(text) {
            var match = text.match(/\b(black|white|silver|gr[ae]y|red|blue|green|brown|beige|gold|orange|yellow|purple|burgundy|maroon|tan|cream|bronze)\b/);
            return match ? match[1] : null;
        }

        function withMaximumPrice(url, maximumPrice) {
            if (!maximumPrice) return url;
            var target = new URL(url, window.location.origin);
            target.searchParams.set("maximumPrice", maximumPrice);
            return target.pathname + target.search + target.hash;
        }

        function withInventoryFilters(url, make, maximumYear, color) {
            var target = new URL(url, window.location.origin);
            if (make) target.searchParams.set("make", make);
            if (maximumYear) target.searchParams.set("maximumYear", maximumYear);
            if (color) target.searchParams.set("color", color);
            return target.pathname + target.search + target.hash;
        }

        function recentVehicleDestination() {
            for (var index = conversation.length - 1; index >= 0; index -= 1) {
                var vehicles = conversation[index].vehicles;
                if (!vehicles || !vehicles.length) continue;
                if (vehicles.length !== 1) return { ambiguous: true };

                var url = resultValue(vehicles[0], "Url", "url");
                var title = resultValue(vehicles[0], "Title", "title") || "vehicle";
                if (!url) return null;

                try {
                    var target = new URL(url, window.location.origin);
                    if (target.origin !== window.location.origin) return null;
                    return { url: target.pathname + target.search + target.hash, label: title };
                } catch (_) {
                    return null;
                }
            }
            return null;
        }

        function navigationRequest(text) {
            var normalized = normalizedNavigationText(text);
            var hasVerb = hasNavigationVerb(normalized);
            var maximumPrice = requestedMaximumPrice(normalized);
            var maximumYear = requestedMaximumYear(normalized);
            var inventoryMake = requestedInventoryMake(normalized);
            var inventoryColor = requestedInventoryColor(normalized);
            var destination;

            if (/\b(reset|clear|remove)\b.*\b(?:inventory\s+)?filters?\b/.test(normalized)) {
                destination = { url: $widget.data("inventory-url"), label: "inventory with filters cleared" };
            } else if (/\b(this|that|the) vehicle\b/.test(normalized) && /\b(open|view|show|take|go)\b/.test(normalized)) {
                var vehicleDestination = recentVehicleDestination();
                if (vehicleDestination && vehicleDestination.ambiguous) return { ambiguousVehicle: true };
                return vehicleDestination || { missingVehicle: true };
            } else if (/\b(test drive|schedule (?:a )?drive)\b/.test(normalized)) {
                destination = { url: $widget.data("test-drive-url"), label: "test-drive page" };
            } else if (/\b(financing|finance application|financing application|credit application|loan application|apply for (?:a )?(?:loan|financing))\b/.test(normalized)) {
                destination = { url: $widget.data("financing-url"), label: "financing application" };
            } else if (/\b(staff|staff page|our team|team page)\b/.test(normalized)) {
                destination = { url: $widget.data("staff-url"), label: "staff page" };
            } else if (/\btestimonials?\b/.test(normalized)) {
                destination = { url: $widget.data("testimonials-url"), label: "testimonials" };
            } else if (/\b(?:customer )?blogs?(?: page)?\b/.test(normalized)) {
                destination = { url: $widget.data("blog-url"), label: "blog" };
            } else if (/\bprivacy(?: policy)?\b/.test(normalized)) {
                destination = { url: $widget.data("privacy-url"), label: "privacy policy" };
            } else if (/\bterms(?: and conditions| of use)?\b/.test(normalized)) {
                destination = { url: $widget.data("terms-url"), label: "terms and conditions" };
            } else if (/\babout(?: us)?(?: page)?\b/.test(normalized)) {
                destination = { url: $widget.data("about-url"), label: "About Us page" };
            } else if (/(?:^|[^\w$.,])(?:between\s+(?:18|19|20)[0-9]{2}\s+and\s+|(?:18|19|20)[0-9]{2}\s*(?:[-\u2010-\u2015]|to\b|through\b)\s*)(?:18|19|20)[0-9]{2}(?!\w|[.,][0-9]|\s*(?:miles?|mi|km|dollars?|usd)\b)/i.test(text)) {
                return null;
            } else if (/\b(suvs?|sport utility vehicles?)\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("suvs-url"), maximumPrice), label: "SUV inventory" };
            } else if (/\bsedans?\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("sedans-url"), maximumPrice), label: "sedan inventory" };
            } else if (/\bwagons?\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("wagons-url"), maximumPrice), label: "wagon inventory" };
            } else if (/\btrucks?\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("trucks-url"), maximumPrice), label: "truck inventory" };
            } else if (/\bvans?\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("vans-url"), maximumPrice), label: "van inventory" };
            } else if (/\bconvertibles?\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("convertibles-url"), maximumPrice), label: "convertible inventory" };
            } else if (/\bhatchbacks?\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("hatchbacks-url"), maximumPrice), label: "hatchback inventory" };
            } else if (/\bcoupes?\b/.test(normalized)) {
                destination = { url: withMaximumPrice($widget.data("coupes-url"), maximumPrice), label: "coupe inventory" };
            } else if (/\b(inventory|vehicles? for sale|all vehicles?)\b/.test(normalized)) {
                destination = {
                    url: withInventoryFilters($widget.data("inventory-url"), inventoryMake, maximumYear, inventoryColor),
                    label: inventoryMake || maximumYear || inventoryColor ? "filtered inventory" : "inventory"
                };
            } else if (/\b(home|home page|homepage)\b/.test(normalized)) {
                destination = { url: $widget.data("home-url"), label: "home page" };
            }

            if (!destination) return null;
            if (hasVerb) return destination;

            var exactDestination = /^(?:the |gtx )?(?:home|home page|homepage|inventory|dashboard|staff|staff page|financing|financing application|suvs?|sedans?|wagons?|trucks?|vans?|convertibles?|hatchbacks?|coupes?)$/;
            return exactDestination.test(normalized) ? destination : null;
        }

        function hasNavigationAccess(requiredRole) {
            if (!requiredRole) return true;
            var context = window.gtx || {};
            var role = $.trim(String(context.currentRole || "user")).toLowerCase();
            var required = String(requiredRole).toLowerCase();
            var permissions = context.menuPermissions || [];
            if (required === "administrator") return context.isMajordome === true;
            if (required === "admin" || required === "staff" || required === "owner") return role !== "" && role !== "user";
            return $.grep(permissions, function (permission) { return String(permission).toLowerCase() === required; }).length > 0;
        }

        function openNavigationDestination(destination) {
            if (destination.ambiguousVehicle) {
                addMessage("assistant", "I found more than one vehicle in the latest results. Please use the View Details button on the vehicle you want.");
                return;
            }

            if (!destination.url) {
                addMessage("assistant", "I do not have a vehicle to open yet. Ask me to find one first.");
                return;
            }

            if (destination.requiredRole && !hasNavigationAccess(destination.requiredRole)) {
                addMessage("assistant", "Please log in to open " + destination.label + ". After login, I'll take you there.");
                window.gtxReturnUrl = destination.url;
                window.gtxRequiredRole = destination.requiredRole;
                if (typeof window.getLoginModal === "function" && $("#loginModal").length) {
                    window.getLoginModal().show();
                } else {
                    window.location.assign(destination.url);
                }
                return;
            }

            addMessage("assistant", "Opening " + destination.label + "...", "is-thinking", null, null, false);
            window.setTimeout(function () {
                window.location.assign(destination.url);
            }, 150);
        }

        function isSavedCommandPhrase(text) {
            var normalized = $.trim(String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " "));
            return /\b(inventory dashboard|inventory management|majordome inventory)\b/.test(normalized);
        }

        function handleServerNavigation(navigation) {
            var destination = {
                url: navigation.Url || navigation.url,
                label: navigation.Label || navigation.label || "that page",
                requiredRole: navigation.RequiredRole || navigation.requiredRole || null
            };
            openNavigationDestination(destination);
        }

        function updateMarketProgress($thinking, progress) {
            var appraisal = progress === "market-appraisal";
            var label = appraisal ? "MarketCheck AI" : progress === true ? "Market" : progress === "dataone" ? "DataOne" : progress === "cargurus" ? "CarGurus" : null;
            if (!label) return false;
            var $copy = $thinking.find(".gtx-chat-copy");
            var $label = $copy.find(".gtx-chat-market-word");
            if ($label.length && $label.text() === label) return true;
            $copy.contents().filter(function () { return this.nodeType === 3; }).remove();
            $label.remove();
            $copy.prepend(document.createTextNode(appraisal ? "Checking " : "Checking the "),
                $("<span>", { "class": "gtx-chat-market-word", text: label }),
                document.createTextNode(appraisal ? "…" : " for you…"));
            return true;
        }

        function sendMessage(text) {
            text = $.trim(text || "");
            if (!text || sending) return;

            rememberRequest(text);
            addMessage("user", text);
            $message.val("");

            if (requestsContactForm(text)) {
                addMessage("assistant", "Please complete this short form and our sales team will follow up with you.");
                showContactForm(text);
                return;
            }

            var destination = isSavedCommandPhrase(text)
                ? null
                : navigationRequest(text);
            if (destination) {
                openNavigationDestination(destination);
                return;
            }

            setSending(true);
            var $thinking = addMessage("assistant", "Checking that for you...", "is-thinking", null, null, false);
            var token = $chatForm.find("input[name='ChatRequestToken']").val();
            var progressUrl = $widget.data("market-progress-url");
            var progressId = "";
            var progressTimer;
            var progressRequest;
            var finished = false;
            if (progressUrl && window.crypto && window.crypto.getRandomValues) {
                var bytes = window.crypto.getRandomValues(new Uint8Array(16));
                for (var i = 0; i < bytes.length; i++) {
                    progressId += ("0" + bytes[i].toString(16)).slice(-2);
                }
                progressTimer = window.setTimeout(checkMarketProgress, 250);
            }

            function checkMarketProgress() {
                progressRequest = $.ajax({
                    url: progressUrl,
                    data: { id: progressId },
                    dataType: "json",
                    timeout: 3000
                }).done(function (progress) {
                    if (finished) return;
                    if (updateMarketProgress($thinking, progress) && progress !== true && progress !== "dataone") return;
                    progressTimer = window.setTimeout(checkMarketProgress, 650);
                }).fail(function () {
                    if (!finished) progressTimer = window.setTimeout(checkMarketProgress, 650);
                });
            }

            $.ajax({
                url: $widget.data("message-url"),
                method: "POST",
                data: {
                    ChatRequestToken: token,
                    Message: text,
                    PreviousResponseId: responseId || "",
                    ProgressId: progressId
                }
            }).done(function (data) {
                $thinking.remove();
                var reply = data && (data.Reply || data.reply);
                responseId = data && (data.ResponseId || data.responseId) || null;
                var vehicles = data && (data.Vehicles || data.vehicles) || [];
                var totalMatches = data && (data.TotalVehicleMatches != null ? data.TotalVehicleMatches : data.totalVehicleMatches);
                var inventoryUrl = data && (data.InventoryUrl || data.inventoryUrl);
                var navigation = data && (data.Navigation || data.navigation);
                if (navigation) {
                    handleServerNavigation(navigation);
                    return;
                }

                var privateReply = data && (data.PrivateReply || data.privateReply);
                var marketReply = data && data.MarketReply;
                var vinDecode = data && (data.VinDecode || data.vinDecode);
                addMessage("assistant", reply || "I could not prepare an answer. Please try again.", "", vehicles, totalMatches, !privateReply, inventoryUrl, marketReply, vinDecode);
            }).fail(function (xhr) {
                $thinking.remove();
                if (responseId && xhr && xhr.status === 502) responseId = null;
                addMessage("assistant", errorMessage(xhr, "I could not reach the assistant. Please try again."), "is-error");
            }).always(function () {
                finished = true;
                window.clearTimeout(progressTimer);
                if (progressRequest) progressRequest.abort();
                setSending(false);
                $message.trigger("focus");
            });
        }

        function resetChat() {
            vinReportReturnFocus = null;
            var reportModal = window.bootstrap && window.bootstrap.Modal
                && window.bootstrap.Modal.getInstance($vinReportModal.get(0));
            if (reportModal) reportModal.hide();
            clearVinReport();
            closeCommandGuide(false);
            responseId = null;
            conversation = [];
            removeStoredChat();
            $messages.empty();
            greetingRequested = false;
            requestGreeting();
            $lead.addClass("d-none");
            $panel.removeClass("is-contact-open");
            $chatForm.removeClass("d-none");
        }

        function openCrewComposer() {
            closeCommandGuide(false);
            $crewFeedback.text("");
            $crewComposer.prop("hidden", false);
            $crewOpenButton.attr("aria-expanded", "true");
            $crewDraft.trigger("focus");
        }

        function closeCrewComposer(restoreFocus) {
            if (!$crewComposer.length || $crewComposer.prop("hidden")) return;
            $crewComposer.prop("hidden", true);
            $crewOpenButton.attr("aria-expanded", "false");
            if (restoreFocus) $crewOpenButton.trigger("focus");
        }

        function renderCrewMessage(item) {
            var $entry = $("<div>", { "class": "gtx-chat-crew-entry text-bg-danger rounded-3 shadow-sm p-3 mb-2" });
            var $heading = $("<div>", { "class": "d-flex align-items-start justify-content-between gap-2 mb-1" }).appendTo($entry);
            $("<div>", { "class": "fw-semibold", text: "Crew message" }).appendTo($heading);
            $("<button>", {
                "class": "btn-close btn-close-white flex-shrink-0 opacity-100",
                type: "button",
                "aria-label": "Dismiss crew message"
            }).on("click", function () {
                var returnFocus = document.activeElement === this;
                crewState.messages = crewState.messages.filter(function (message) { return message.id !== item.id; });
                saveCrewState();
                $entry.remove();
                if (returnFocus) $panel.find("[data-chat-close]").trigger("focus");
            }).appendTo($heading);
            $("<div>", { "class": "gtx-chat-crew-text", text: item.text }).appendTo($entry);
            $messages.append($entry);
            scrollMessages();
        }

        function readCrewState() {
            try { return JSON.parse(window.sessionStorage.getItem(crewStorageKey)); }
            catch (_) { return null; }
        }

        function saveCrewState() {
            try {
                if (crewState) window.sessionStorage.setItem(crewStorageKey, JSON.stringify(crewState));
                else window.sessionStorage.removeItem(crewStorageKey);
            } catch (_) { /* Crew messages stay in this page when storage is unavailable. */ }
        }

        function clearCrewMessages() {
            if (crewState) crewState.messages = [];
            saveCrewState();
            $messages.find(".gtx-chat-crew-entry").remove();
        }

        function isCrewMessage(item) {
            return item && /^[a-f0-9-]{32,36}$/i.test(item.id)
                && typeof item.text === "string" && item.text.length > 0 && item.text.length <= 280;
        }

        function claimCrewAutoOpen(id) {
            try {
                var ids = JSON.parse(window.localStorage.getItem(crewSeenKey) || "[]");
                if (!Array.isArray(ids)) ids = [];
                if (ids.indexOf(id) >= 0) return false;
                ids.push(id);
                window.localStorage.setItem(crewSeenKey, JSON.stringify(ids.slice(-200)));
            } catch (_) { /* The current tab can still open the chat when storage is unavailable. */ }
            return true;
        }

        function pollCrewMessages() {
            if (!crewState || document.hidden || crewPollRequest) return;
            crewPollRequest = $.ajax({
                url: $widget.attr("data-crew-url"),
                method: "GET",
                cache: false,
                dataType: "json",
                timeout: 8000,
                data: { since: crewState.since, roleId: crewRole }
            }).done(function (items) {
                if (document.hidden || !Array.isArray(items)) return;
                var changed = false;
                items.forEach(function (item) {
                    if (!isCrewMessage(item) || crewState.seen.indexOf(item.id) >= 0) return;
                    crewState.seen.push(item.id);
                    crewState.messages.push(item);
                    if (claimCrewAutoOpen(item.id) && $panel.prop("hidden")) revealChatPanel();
                    renderCrewMessage(item);
                    changed = true;
                });
                if (changed) {
                    crewState.seen = crewState.seen.slice(-200);
                    saveCrewState();
                }
            }).fail(function (xhr) {
                if (xhr.status !== 401 && xhr.status !== 403 && xhr.status !== 404) return;
                window.clearInterval(crewPollTimer);
                crewState = null;
                clearCrewMessages();
            }).always(function () { crewPollRequest = null; });
        }

        function initializeCrewMessages() {
            if (!crewRole || !$widget.attr("data-crew-url")) {
                saveCrewState();
                return;
            }
            var startedAt = Number($widget.attr("data-crew-started-at"));
            var stored = readCrewState();
            crewState = { role: crewRole, since: startedAt, messages: [], seen: [] };
            if (stored && stored.role === crewRole && stored.since > 0 && stored.since <= startedAt) {
                crewState.since = stored.since;
                if (Array.isArray(stored.messages)) crewState.messages = stored.messages.filter(isCrewMessage);
                if (Array.isArray(stored.seen)) crewState.seen = stored.seen.slice(-200);
            }
            crewState.messages.forEach(renderCrewMessage);
            saveCrewState();
            $(document).on("visibilitychange.gtxCrew", pollCrewMessages);
            $(window).on("focus.gtxCrew", pollCrewMessages).on("pageshow.gtxCrew", function (event) {
                if (event.originalEvent && event.originalEvent.persisted) pollCrewMessages();
            });
            crewPollTimer = window.setInterval(pollCrewMessages, 10000);
            pollCrewMessages();
        }

        function requestGreeting() {
            if (greetingRequested) return;
            greetingRequested = true;
            var requestVersion = ++greetingRequestVersion;
            var token = $chatForm.find("input[name='ChatRequestToken']").val();
            var $connecting = addMessage("assistant", "Connecting...", "is-thinking", null, null, false);

            $.ajax({
                url: $widget.data("greeting-url"),
                method: "POST",
                data: { ChatRequestToken: token }
            }).done(function (data) {
                if (requestVersion !== greetingRequestVersion) return;

                var greeting = $.trim(String(data && (data.Reply || data.reply) || ""));
                if (!greeting || conversation.length) return;

                $messages.children().not(".gtx-chat-crew-entry").remove();
                addMessage("assistant", greeting);
            }).fail(function () {
                if (requestVersion === greetingRequestVersion) greetingRequested = false;
            }).always(function () {
                $connecting.remove();
            });
        }

        function loadSalespeople() {
            if (salespeopleLoaded || !$salesperson.length) {
                return $.Deferred().resolve().promise();
            }
            if (salespeopleRequest) return salespeopleRequest;

            $salesperson.prop("disabled", true);
            salespeopleRequest = $.ajax({
                url: $widget.data("salespeople-url"),
                method: "GET",
                cache: false
            }).done(function (employees) {
                $.each(employees || [], function (_, employee) {
                    var id = employee && (employee.id != null ? employee.id : employee.Id);
                    var name = employee && (employee.name || employee.Name);
                    if (id > 0 && name) {
                        salespeople.push({ id: Number(id), name: String(name) });
                        $("<option>", { value: id, text: name }).appendTo($salesperson);
                    }
                });
                salespeopleLoaded = true;
            }).fail(function () {
                salespeopleRequest = null;
            }).always(function () {
                $salesperson.prop("disabled", false);
            });

            return salespeopleRequest;
        }

        function normalizedWords(value) {
            return $.trim(String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " "))
                .split(/\s+/)
                .filter(Boolean);
        }

        function selectNamedSalesperson(contactText) {
            if (!contactText || !salespeople.length) return;

            var requestWords = normalizedWords(contactText);
            var requestText = " " + requestWords.join(" ") + " ";
            var fullNameMatches = $.grep(salespeople, function (employee) {
                var name = normalizedWords(employee.name).join(" ");
                return name && requestText.indexOf(" " + name + " ") >= 0;
            });
            var matches = fullNameMatches;

            if (matches.length !== 1) {
                matches = $.grep(salespeople, function (employee) {
                    var nameWords = normalizedWords(employee.name);
                    return nameWords.length && $.inArray(nameWords[0], requestWords) >= 0;
                });
            }
            if (matches.length !== 1) {
                matches = $.grep(salespeople, function (employee) {
                    var nameWords = normalizedWords(employee.name);
                    var lastName = nameWords[nameWords.length - 1];
                    return lastName && $.inArray(lastName, requestWords) >= 0;
                });
            }

            $salesperson.val(matches.length === 1 ? String(matches[0].id) : "0");
        }

        function showContactForm(contactText) {
            $lead.removeClass("d-none");
            $panel.addClass("is-contact-open");
            $chatForm.addClass("d-none");
            if (typeof contactText === "string" && contactText) {
                $salesperson.val("0");
            }
            loadSalespeople().done(function () {
                selectNamedSalesperson(typeof contactText === "string" ? contactText : "");
            });
            var stock = new URLSearchParams(window.location.search).get("stock");
            if (stock) $leadForm.find("[name='VehicleStock']").val(stock);
            $leadForm.find("[name='FirstName']").trigger("focus");
        }

        $vinReportModal.on("hidden.bs.modal", clearVinReport);
        $launcher.on("click", openChat);
        $widget.on("click", "[data-chat-close]", closeChat);
        $widget.on("click", "[data-chat-help]", function () {
            if ($commandGuide.prop("hidden")) openCommandGuide();
            else closeCommandGuide();
        });
        $widget.on("click", "[data-chat-help-close]", function () { closeCommandGuide(); });
        $widget.on("click", "[data-chat-guide-toggle]", function () {
            var $toggle = $(this);
            var expanded = $toggle.attr("aria-expanded") === "true";
            $toggle.attr("aria-expanded", expanded ? "false" : "true");
            $toggle.find(".gtx-chat-guide-chevron")
                .toggleClass("bi-chevron-down", expanded)
                .toggleClass("bi-chevron-up", !expanded);
            $toggle.closest(".gtx-chat-command-guide-group")
                .nextUntil(".gtx-chat-command-guide-group")
                .prop("hidden", expanded);
        });
        $widget.on("click", "[data-chat-reset]", function () {
            clearCrewMessages();
            closeCrewComposer(false);
            $crewDraft.val("");
            resetChat();
        });
        $crewOpenButton.on("click", function () { openCrewComposer(); });
        $crewComposer.on("click", "[data-chat-crew-cancel]", function () { closeCrewComposer(true); });
        $crewComposer.on("submit", function (event) {
            event.preventDefault();
            var text = $.trim($crewDraft.val());
            if (!text) {
                $crewFeedback.text("Enter a crew message.");
                $crewDraft.trigger("focus");
                return;
            }
            if (text.length > $crewDraft.prop("maxLength")) {
                $crewFeedback.text("Use 280 characters or fewer.");
                $crewDraft.trigger("focus");
                return;
            }

            var $fields = $crewComposer.find("fieldset");
            if ($fields.prop("disabled")) return;
            $fields.prop("disabled", true);
            $crewFeedback.text("");
            $.ajax({
                url: $widget.attr("data-crew-send-url"),
                method: "POST",
                data: {
                    ChatRequestToken: $chatForm.find("input[name='ChatRequestToken']").val(),
                    Message: text
                }
            }).done(function (data) {
                if (!data || !(data.Success || data.success)) {
                    var reply = data && (data.Reply || data.reply);
                    $crewFeedback.text(reply || "The crew message could not be sent.");
                    return;
                }
                $crewDraft.val("");
                closeCrewComposer(true);
            }).fail(function (xhr) {
                $crewFeedback.text(errorMessage(xhr, "The crew message could not be sent."));
            }).always(function () { $fields.prop("disabled", false); });
        });
        $widget.on("click", "[data-chat-contact]", function () {
            closeCommandGuide(false);
            showContactForm("");
        });
        $widget.on("click", "[data-chat-contact-close]", function () {
            $lead.addClass("d-none");
            $panel.removeClass("is-contact-open");
            $chatForm.removeClass("d-none");
            $message.trigger("focus");
        });
        $widget.on("click", "[data-chat-prompt]", function () {
            closeCommandGuide(false);
            openChat();
            sendMessage($(this).data("chat-prompt"));
        });

        $widget.on("keydown", function (event) {
            if (event.key === "Escape" && $crewComposer.length && !$crewComposer.prop("hidden")) {
                event.preventDefault();
                closeCrewComposer(true);
            } else if (event.key === "Escape" && !$commandGuide.prop("hidden")) {
                event.preventDefault();
                closeCommandGuide();
            }
        });

        $chatForm.on("submit", function (event) {
            event.preventDefault();
            sendMessage($message.val());
        });

        $message.on("keydown", function (event) {
            if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                moveThroughRequestHistory(event.key === "ArrowUp" ? -1 : 1);
            } else if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                $chatForm.trigger("submit");
            }
        }).on("input", function () {
            if (!applyingRequestHistory) {
                requestHistoryIndex = -1;
                requestHistoryDraft = this.value;
            }
            this.style.height = "auto";
            this.style.height = Math.min(this.scrollHeight, 112) + "px";
        });

        $leadForm.on("submit", function (event) {
            event.preventDefault();
            if (!this.checkValidity()) {
                this.reportValidity();
                return;
            }

            var $submit = $leadForm.find("button[type='submit']");
            var $submitLabel = $submit.find("[data-chat-submit-label]");
            $submit.prop("disabled", true);
            $submitLabel.text("Sending...");
            $leadFeedback.removeClass("is-error is-success").text("");

            $.ajax({
                url: $widget.data("lead-url"),
                method: "POST",
                data: $leadForm.serialize()
            }).done(function (data) {
                var message = data && (data.message || data.Message) || "Your request was sent.";
                var delivered = data && data.success !== false;
                var saved = data && (data.saved === true || data.Saved === true);
                $leadFeedback.addClass(delivered ? "is-success" : "is-warning").text(message);
                if (delivered || saved) {
                    $leadForm.get(0).reset();
                    addMessage("assistant", message, delivered ? "" : "is-warning");
                }
            }).fail(function (xhr) {
                $leadFeedback.addClass("is-error").text(errorMessage(xhr, "We could not submit your request."));
            }).always(function () {
                $submit.prop("disabled", false);
                $submitLabel.text("Send request");
            });
        });

        (function restoreChat() {
            var state = loadStoredChat();
            if (!state) return;

            responseId = state.responseId;
            conversation = state.messages;
            greetingRequested = conversation.length > 0;
            if (conversation.length) {
                $messages.empty();
                $.each(conversation, function (_, item) {
                    addMessage(
                        item.role,
                        item.text,
                        item.extraClass,
                        item.vehicles,
                        item.totalMatches,
                        false,
                        item.inventoryUrl);
                });
            }

            if (state.isOpen) {
                $panel.prop("hidden", false);
                $launcher.attr("aria-expanded", "true").addClass("d-none");
                requestGreeting();
                scrollMessages();
            }
        })();
        initializeCrewMessages();
    });
})(jQuery, window, document);
