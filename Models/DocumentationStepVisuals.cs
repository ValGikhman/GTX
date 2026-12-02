using System;
using System.Collections.Generic;

namespace GTX.Models
{
    public sealed class DocumentationStepVisual
    {
        internal DocumentationStepVisual(string icon, string label, string detail)
        {
            Icon = icon;
            Label = label;
            Detail = detail;
        }

        public string Icon { get; }
        public string Label { get; }
        public string Detail { get; }
    }

    public static class DocumentationStepVisuals
    {
        private static readonly IReadOnlyDictionary<string, IReadOnlyList<DocumentationStepVisual>> Visuals =
            new Dictionary<string, IReadOnlyList<DocumentationStepVisual>>(StringComparer.Ordinal)
            {
                ["sign-in"] = Steps(
                    Step("bi-key", "Password", "Log in dialog"),
                    Step("bi-gear", "Gear menu", "Desktop header"),
                    Step("bi-book", "Documentation", "Mobile menu"),
                    Step("bi-box-arrow-right", "Logout", "Log in dialog")),
                ["search-documentation"] = Steps(
                    Step("bi-search", "What are you trying to do?", "Find a guide"),
                    Step("bi-card-text", "Search results", "Open a guide from its matching excerpt"),
                    Step("bi-keyboard", "Enter", "Up and Down move focus. Escape clears the field.")),
                ["choose-inventory-workspace"] = Steps(
                    Step("bi-car-front", "Inventory", "Public navigation"),
                    Step("bi-card-list", "Vehicle details", "Open a vehicle card"),
                    Step("bi-gear", "Gear menu", "Staff tools for your role")),
                ["inventory-dashboard"] = Steps(
                    Step("bi-bar-chart", "Inventory By Status", "Dashboard charts"),
                    Step("bi-funnel", "Inventory Detail", "Review the grid after choosing a chart filter"),
                    Step("bi-x-circle", "Clear filters", "Dashboard filter bar")),
                ["inventory-dashboard-location-code"] = Steps(
                    Step("bi-calendar-month", "Last 30 days", "Dashboard reporting period"),
                    Step("bi-geo-alt", "Inventory By Location Code", "Chart or legend"),
                    Step("bi-x-circle", "Clear filters", "Dashboard filter bar")),
                ["edit-vehicle"] = Steps(
                    Step("bi-pencil-square", "Add inventory / Edit inventory", "Actions for a new record. Vehicle Tasks for an existing one."),
                    Step("bi-upc-scan", "VIN", "Confirm the stock number before decoding"),
                    Step("bi-save", "Save inventory", "Check odometer, status, and prices first")),
                ["vehicle-images-and-details"] = Steps(
                    Step("bi-images", "Create / Delete", "Tasks > Images"),
                    Step("bi-upc-scan", "Create / Delete", "Tasks > DataOne"),
                    Step("bi-book", "Create / Delete", "Tasks > Story")),
                ["inventory-upload"] = Steps(
                    Step("bi-cloud-arrow-up", "Upload inventory", "Choose the inventory CSV in Management"),
                    Step("bi-list-check", "Review the upload preview", "Look for validation errors and unexpected changes"),
                    Step("bi-play-fill", "Start", "Upload inventory dialog")),
                ["inventory-import-history"] = Steps(
                    Step("bi-calendar-event", "Upload date", "Review each change category in Management"),
                    Step("bi-arrow-counterclockwise", "Roll back this upload", "Compare the upload and restore dates in the confirmation dialog"),
                    Step("bi-card-checklist", "Check the restored vehicles", "Verify affected stock numbers")),
                ["inventory-price-history"] = Steps(
                    Step("bi-search", "Stock number", "Find the vehicle in the Majordome grid"),
                    Step("bi-graph-up", "View", "Price History column"),
                    Step("bi-tag", "Transparent Price", "Confirm the current price on the public listing")),
                ["decode-a-vin"] = Steps(
                    Step("bi-database", "DataOne / MarketCheck", "Provider menu"),
                    Step("bi-upc-scan", "Decode VIN", "Enter the 17-character VIN first"),
                    Step("bi-card-list", "VIN report", "Year, make, model, trim, and equipment")),
                ["research-vehicle-value"] = Steps(
                    Step("bi-car-front", "Individual", "VIN, odometer miles, ZIP code, and radius"),
                    Step("bi-search", "Research price", "Run the appraisal"),
                    Step("bi-list-columns", "Comparables", "Review trim, mileage, and distance")),
                ["calculate-auction-bid"] = Steps(
                    Step("bi-tag", "Expected resale price", "Auction panel"),
                    Step("bi-calculator", "Maximum hammer bid", "Review auction fee, transport, and minimum profit"),
                    Step("bi-currency-dollar", "Current hammer bid", "Compare investment and profit at the live bid")),
                ["batch-appraisal"] = Steps(
                    Step("bi-toggles", "Multiple", "Confirm ZIP code and radius"),
                    Step("bi-file-earmark-arrow-up", "Drop your auction PDF or CSV here", "Review the file summary"),
                    Step("bi-play-fill", "Appraise all", "Review the Auction shortlist after the run")),
                ["schedule-website-alert"] = Steps(
                    Step("bi-megaphone", "Title", "Enter the title and Message in Alerts"),
                    Step("bi-calendar-range", "Start Date / End Date", "Check Active, Type, Display, and Target"),
                    Step("bi-save", "Create Announcement / Save Changes", "Check the target page during the scheduled window")),
                ["publish-blog-post"] = Steps(
                    Step("bi-pencil-square", "Title", "Review the body and media in the post editor"),
                    Step("bi-toggle-on", "Published", "Set visibility before saving"),
                    Step("bi-journal-richtext", "Blog", "Verify the article on the public site")),
                ["manage-featured-offer"] = Steps(
                    Step("bi-pencil-square", "Card content", "Write the offer and add images"),
                    Step("bi-save", "Save special", "Set Published before saving"),
                    Step("bi-box-arrow-up-right", "View special", "Open the offer from the public Specials page")),
                ["update-staff-profile"] = Steps(
                    Step("bi-person-badge", "Position", "Check the name and work contact details"),
                    Step("bi-toggle-on", "Active", "Review the photo and set public visibility"),
                    Step("bi-people", "Our staff", "Verify the saved profile")),
                ["search-public-inventory"] = Steps(
                    Step("bi-search", "Search within results...", "Inventory search field"),
                    Step("bi-funnel", "Year / Body / Miles / Price", "Expand a filter on the left"),
                    Step("bi-sort-down", "Sort by", "Use Views to change the desktop card layout")),
                ["vehicle-details"] = Steps(
                    Step("bi-tag", "Transparent Price", "Check stock number, VIN, and mileage in the header"),
                    Step("bi-camera", "Photos", "Open an image to enlarge it"),
                    Step("bi-calendar-event", "Schedule test drive", "Vehicle actions beside CARFAX and Contact us"),
                    Step("bi-link-45deg", "Copy the listing URL", "Include the stock number when sharing")),
                ["compare-vehicles"] = Steps(
                    Step("bi-columns-gap", "Compare", "Vehicle card control"),
                    Step("bi-stars", "Compare", "Selection tray action"),
                    Step("bi-x-circle", "Remove", "Remove a vehicle from the selection tray")),
                ["use-ask-gtx"] = Steps(
                    Step("bi-chat-dots", "Ask GTX", "Enter a request with specific vehicle filters"),
                    Step("bi-card-list", "Vehicle cards", "Review matches and open a listing"),
                    Step("bi-sliders", "Simplify the request", "Try one fewer equipment filter")),
                ["manage-role-access"] = Steps(
                    Step("bi-grid-1x2", "Menu access", "Choose the tools available to the role"),
                    Step("bi-key", "Confirm Password", "Required when setting a new password"),
                    Step("bi-save", "Save / Create", "Verify the role's staff menu")),
                ["update-dealership-hours"] = Steps(
                    Step("bi-building", "Company & contact", "Use Location & research for showroom details"),
                    Step("bi-clock", "Business hours", "Opens, Closes, and Closed for each day"),
                    Step("bi-save", "Save profile", "Verify the hours on the public site")),
                ["configure-connected-services"] = Steps(
                    Step("bi-plug", "Services", "Find the feature's integration card"),
                    Step("bi-save", "Save", "Use the affected service's card"),
                    Step("bi-check2-circle", "Verify the feature", "Record provider name and error text if it fails")),
                ["manage-chatbot-commands"] = Steps(
                    Step("bi-chat-square-quote", "Choose action", "Enter a distinct phrase first"),
                    Step("bi-grid", "Public pages / Staff pages", "Review the destination and required access"),
                    Step("bi-check2-circle", "Save command", "Test the exact phrase in Ask GTX")),
                ["inspect-sitemap"] = Steps(
                    Step("bi-diagram-3", "Sitemap Viewer", "Check the generation timestamp in UTC"),
                    Step("bi-search", "Search URLs", "Enter a stock number, make, model, or route"),
                    Step("bi-link-45deg", "Check the public listing", "Verify a vehicle record if its URL is missing")),
                ["missing-menu-or-access"] = Steps(
                    Step("bi-box-arrow-in-right", "Log in", "Use the password for the intended role"),
                    Step("bi-person-badge", "Role and tool names", "Share these with the site administrator"),
                    Step("bi-link-45deg", "Page path and action", "Include both when reporting a permission error")),
                ["listing-missing-or-outdated"] = Steps(
                    Step("bi-search", "Search within results...", "Clear filters and search by stock number"),
                    Step("bi-car-front", "Stock number", "Confirm the listing before checking its price or photo"),
                    Step("bi-card-text", "Report the listing", "Include stock number, page URL, and both values")),
                ["check-health-and-report"] = Steps(
                    Step("bi-clipboard", "Record the error message", "Include the page path, time zone, and role"),
                    Step("bi-activity", "Live status", "Check the timestamp and affected provider in Health"),
                    Step("bi-card-checklist", "Report the issue", "Include the expected result and redact private details"))
            };

        public static IReadOnlyList<DocumentationStepVisual> ForArticle(string articleId)
        {
            return Visuals.TryGetValue(articleId ?? string.Empty, out var steps)
                ? steps
                : Array.Empty<DocumentationStepVisual>();
        }

        private static IReadOnlyList<DocumentationStepVisual> Steps(params DocumentationStepVisual[] steps)
        {
            return Array.AsReadOnly(steps);
        }

        private static DocumentationStepVisual Step(string icon, string label, string detail)
        {
            return new DocumentationStepVisual(icon, label, detail);
        }
    }
}
