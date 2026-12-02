using GTX.Common;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GTX.Models
{
    public sealed class DocumentationIllustration
    {
        public DocumentationIllustration(string articleId, int width, int height, string alt, string caption, bool administratorOnly = false)
            : this(articleId, articleId, width, height, alt, caption, administratorOnly: administratorOnly)
        {
        }

        public DocumentationIllustration(string id, string articleId, int width, int height, string alt, string caption,
            int? stepNumber = null, MajordomeItem? additionalPermission = null, bool administratorOnly = false)
        {
            Id = id;
            ArticleId = articleId;
            Width = width;
            Height = height;
            Alt = alt;
            Caption = caption;
            StepNumber = stepNumber;
            AdditionalPermission = additionalPermission;
            AdministratorOnly = administratorOnly;
        }

        public string Id { get; }
        public string ArticleId { get; }
        public int Width { get; }
        public int Height { get; }
        public string Alt { get; }
        public string Caption { get; }
        public int? StepNumber { get; }
        internal MajordomeItem? AdditionalPermission { get; }
        internal bool AdministratorOnly { get; }

        internal bool CanRead(SiteRoleModel role)
        {
            return (!AdministratorOnly || SiteAccess.IsMajordome(role)) &&
                (!AdditionalPermission.HasValue || SiteAccess.Can(role, AdditionalPermission.Value)) &&
                DocumentationCatalog.CanReadArticle(role, ArticleId);
        }
    }

    public static class DocumentationIllustrations
    {
        private static readonly IReadOnlyList<DocumentationIllustration> Illustrations = Array.AsReadOnly(new[]
        {
            new DocumentationIllustration("sign-in", 524, 277,
                "GTX login dialog with an arrow pointing to the password field.",
                "Enter the password for your GTX role, then select Log in."),
            new DocumentationIllustration("search-documentation", 1031, 408,
                "Documentation search with an arrow pointing to the search field and matching guides below it.",
                "Enter a task or tool name to see ranked guides and matching excerpts."),
            new DocumentationIllustration("choose-inventory-workspace", 390, 120,
                "Public Inventory link and Documentation link in the staff menu, marked with red arrows.",
                "Open Inventory for the public listings or use the gear menu to open Documentation."),
            new DocumentationIllustration("inventory-dashboard", 828, 848,
                "Inventory Dashboard with sample data and arrows pointing to Last 30 days and the Columns chart selector.",
                "Choose a reporting period and change the Inventory dynamics chart type."),
            new DocumentationIllustration("inventory-dashboard-location-code", 243, 341,
                "Inventory By Location Code chart with an arrow pointing to its location filters.",
                "Select a location in the chart or legend to filter Inventory Detail."),
            new DocumentationIllustration("edit-vehicle", 1015, 445,
                "Edit inventory dialog with red arrows pointing to the Stock and VIN fields above Pricing and Mileage.",
                "Confirm Stock and VIN before changing mileage or pricing."),
            new DocumentationIllustration("vehicle-images-and-details-full", "vehicle-images-and-details", 764, 726,
                "An open Tasks menu with Vehicle, Images, DataOne, and Story groups and an arrow pointing to Tasks.",
                "Open Tasks on the vehicle's row to find its photo, specification, and story actions.",
                additionalPermission: MajordomeItem.Appraisal),
            new DocumentationIllustration("vehicle-images-and-details", 764, 642,
                "An open Tasks menu with Vehicle, Images, DataOne, and Story groups and an arrow pointing to Tasks.",
                "Open Tasks on the vehicle's row to find its photo, specification, and story actions."),
            new DocumentationIllustration("vehicle-tasks-images", "vehicle-images-and-details", 368, 258,
                "Close-up of Tasks > Images with red arrows pointing to Create and Delete.",
                "Create opens photo upload. Delete removes the stock photos.", stepNumber: 1),
            new DocumentationIllustration("vehicle-tasks-dataone", "vehicle-images-and-details", 368, 258,
                "Close-up of Tasks > DataOne with red arrows pointing to Create and Delete.",
                "Create decodes the VIN. Delete clears the saved specifications.", stepNumber: 2),
            new DocumentationIllustration("vehicle-tasks-story", "vehicle-images-and-details", 368, 258,
                "Close-up of Tasks > Story with red arrows pointing to Create and Delete.",
                "Create generates a story. Delete removes the saved story.", stepNumber: 3),
            new DocumentationIllustration("inventory-upload", 1326, 400,
                "Inventory Management with a red arrow pointing to Upload inventory above the grid.",
                "Open Upload inventory to choose a CSV and review its preview."),
            new DocumentationIllustration("inventory-import-history", 296, 367,
                "Selected inventory import date with Added, Updated, Sold, and Current counts.",
                "Choose an upload date and review its status counts before considering a rollback."),
            new DocumentationIllustration("inventory-price-history", 812, 620,
                "Price History dialog with sample Retail price and Internet price lines for a stock number.",
                "Confirm the stock number and compare the recorded retail and internet prices."),
            new DocumentationIllustration("decode-a-vin", 1192, 187,
                "VIN decoder with arrows pointing to the provider menu, VIN field, and Decode VIN button.",
                "Choose a provider, enter the VIN, and select Decode VIN."),
            new DocumentationIllustration("research-vehicle-value", 1200, 198,
                "Appraisal form with arrows pointing to the Individual and Multiple switch, the VIN field, and Research price.",
                "For one vehicle, keep Individual selected. Enter the VIN and mileage, then review the ZIP code and radius."),
            new DocumentationIllustration("calculate-auction-bid", 1113, 344,
                "Maximum hammer bid panel with red arrows pointing to Expected resale price and Current hammer bid.",
                "After research, review the expected resale price and optionally enter the current hammer bid."),
            new DocumentationIllustration("batch-appraisal", 1353, 490,
                "Appraisal workspace with arrows pointing to the Multiple switch and the PDF or CSV drop zone.",
                "Switch to Multiple, then select or drop an auction file."),
            new DocumentationIllustration("schedule-website-alert", 816, 376,
                "New Announcement form with arrows pointing to Active, Start Date, and End Date.",
                "Turn on Active and set both dates for the announcement window."),
            new DocumentationIllustration("publish-blog-post", 816, 1010,
                "New Blog Post editor with arrows pointing to Title and Create Post.",
                "Enter a title and write the post before saving."),
            new DocumentationIllustration("manage-featured-offer", 816, 684,
                "New Special editor with arrows pointing to the Title field and Published switch.",
                "Set the title and review Published before saving the special."),
            new DocumentationIllustration("update-staff-profile", 814, 570,
                "New Employee form with arrows pointing to the photo file picker and Active switch.",
                "Choose an approved photo and set Active for the public staff page."),
            new DocumentationIllustration("search-public-inventory", 1056, 512,
                "Public Inventory with arrows pointing to the search field and Makes filter.",
                "Use the search field above the results or expand a filter on the left."),
            new DocumentationIllustration("vehicle-details", 1153, 290,
                "Sample vehicle detail page with arrows pointing to the stock number and Transparent Price card.",
                "On the vehicle detail page, confirm the stock number and check Transparent Price for the listed price and fee."),
            new DocumentationIllustration("compare-vehicles", 1081, 510,
                "Two selected vehicle cards and the Compare button in the comparison tray, marked with arrows.",
                "Select vehicles on their cards, then choose Compare in the tray."),
            new DocumentationIllustration("use-ask-gtx", 918, 851,
                "The Ask GTX command guide with arrows pointing to the help button and a sample inventory question.",
                "Open the question-mark guide and choose a sample under Search live inventory."),
            new DocumentationIllustration("manage-role-access", 1024, 636,
                "Sample staff role editor with arrows pointing to the Dashboard switch, the Location Code option, and Save.",
                "Turn on Dashboard to reveal its Location Code option, then save the role.", administratorOnly: true),
            new DocumentationIllustration("manage-chatbot-commands", 624, 474,
                "Add command dialog with arrows pointing to the phrase field and Choose action.",
                "Enter the phrase users will say, then select Choose action."),
            new DocumentationIllustration("update-dealership-hours", 689, 497,
                "Business hours table with arrows pointing to Monday's Opens field and Closed switch.",
                "Enter the opening and closing times for each day or mark it closed."),
            new DocumentationIllustration("configure-connected-services", 1145, 168,
                "Service cards with an arrow pointing to the Enabled switch on the OpenAI card.",
                "Find the card for the integration you want to review."),
            new DocumentationIllustration("inspect-sitemap", 1280, 213,
                "Sitemap Viewer header with a timestamp, URL total, and arrow pointing to the search field.",
                "Check the generation time, then search by route or vehicle."),
            new DocumentationIllustration("missing-menu-or-access", 1297, 425,
                "GTX Documentation notice that a guide link is unavailable for the current role.",
                "If a guide link is unavailable, use search or browse the guides your role can open."),
            new DocumentationIllustration("listing-missing-or-outdated", 1028, 515,
                "Inventory results filtered to the example stock number DEMO123, highlighted in search and on the matching card.",
                "Search for the exact stock number, then confirm it on the returned listing."),
            new DocumentationIllustration("check-health-and-report", 281, 260,
                "Live status card in Health with an arrow pointing to Updated.",
                "Check the Updated timestamp on the Live status card.")
        });

        public static IReadOnlyList<DocumentationIllustration> ForArticle(SiteRoleModel role, string articleId)
        {
            return Illustrations.Where(item => item.ArticleId == articleId && item.CanRead(role)).ToArray();
        }

        public static DocumentationIllustration Find(SiteRoleModel role, string id)
        {
            return Illustrations.FirstOrDefault(item => item.Id == id && item.CanRead(role));
        }
    }
}
