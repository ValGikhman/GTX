using GTX.Common;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GTX.Models
{
    public sealed class DocumentationSection
    {
        internal DocumentationSection(string id, string title, string description, string icon, params DocumentationArticle[] articles)
        {
            Id = id;
            Title = title;
            Description = description;
            Icon = icon;
            Articles = Array.AsReadOnly(articles);
        }

        public string Id { get; }
        public string Title { get; }
        public string Description { get; }
        public string Icon { get; }
        public IReadOnlyList<DocumentationArticle> Articles { get; }
    }

    public sealed class DocumentationArticle
    {
        private readonly MajordomeItem? requiredFeature;
        private readonly DashboardPermission? requiredDashboardSection;

        internal DocumentationArticle(string id, MajordomeItem? requiredFeature, string title, string summary, string[] keywords, string[] steps, params string[] notes)
        {
            Id = id;
            this.requiredFeature = requiredFeature;
            Title = title;
            Summary = summary;
            Keywords = Array.AsReadOnly(keywords);
            Steps = Array.AsReadOnly(steps);
            Notes = Array.AsReadOnly(notes);
        }

        internal DocumentationArticle(string id, DashboardPermission requiredDashboardSection, string title, string summary, string[] keywords, string[] steps, params string[] notes)
            : this(id, MajordomeItem.InventoryDashboard, title, summary, keywords, steps, notes)
        {
            this.requiredDashboardSection = requiredDashboardSection;
        }

        public string Id { get; }
        public string Title { get; }
        public string Summary { get; }
        public IReadOnlyList<string> Keywords { get; }
        public IReadOnlyList<string> Steps { get; }
        public IReadOnlyList<string> Notes { get; }

        internal bool CanRead(SiteRoleModel role)
        {
            if (role == null)
            {
                return false;
            }

            return requiredDashboardSection.HasValue
                ? SiteAccess.CanViewDashboardSection(role, requiredDashboardSection.Value)
                : !requiredFeature.HasValue || SiteAccess.Can(role, requiredFeature.Value);
        }
    }

    public static class DocumentationCatalog
    {
        public static IReadOnlyList<DocumentationSection> ForRole(SiteRoleModel role)
        {
            return Sections
                .Select(section => new DocumentationSection(section.Id, section.Title, section.Description, section.Icon,
                    section.Articles.Where(article => article.CanRead(role)).ToArray()))
                .Where(section => section.Articles.Count > 0)
                .ToArray();
        }

        public static bool CanReadArticle(SiteRoleModel role, string articleId)
        {
            return Sections.Any(section => section.Articles.Any(article => article.Id == articleId && article.CanRead(role)));
        }

        private static readonly IReadOnlyList<DocumentationSection> Sections = Array.AsReadOnly(new[]
        {
            new DocumentationSection("getting-started", "Getting started", "Sign in, find your tools, and choose the right workspace.", "bi-compass",
                new DocumentationArticle("sign-in", null, "Sign in and find your tools",
                    "Use a desktop computer for staff sign-in and site administration.",
                    new[] { "login", "log in", "password", "sign out", "logout", "account", "access", "gear menu", "staff menu" },
                    new[] {
                        "Open Log in from the desktop header or from a guide's sign-in page. Enter the password provided for your role and select Log in.",
                        "Open the gear menu in the desktop header to see your staff tools. Documentation is the last item.",
                        "When you finish on a shared computer, open the login dialog and select Logout."
                    },
                    "If an expected tool is missing, confirm your current role and ask the site administrator to review its menu access."),
                new DocumentationArticle("search-documentation", null, "Find an answer in the documentation",
                    "Search across guide titles and instructions using a phrase, a tool name, or a few words about what you want to do.",
                    new[] { "search", "find help", "knowledge base", "keyboard shortcut", "typo", "search results", "guide links" },
                    new[] {
                        "Use the search field or press / from the page to focus it. Try a question such as \"How do I find a vehicle?\" or a short phrase such as \"vehicle details.\"",
                        "Read the matching excerpts and open the guide you need. Search recognizes common alternate terms and small typos.",
                        "Press Enter in the search field to open the top match. Use the Up and Down arrow keys to move between results and Enter to open the focused result. Press Escape to clear the search field or return to it from a result."
                    }),
                new DocumentationArticle("choose-inventory-workspace", null, "Find the right inventory page",
                    "Use the public Inventory to review a listing as a shopper or open an available tool from the staff menu.",
                    new[] { "where do I start", "menu", "inventory overview", "back office", "which tool", "inventory tools" },
                    new[] {
                        "Open Inventory from the public navigation to search listings and compare vehicles.",
                        "Open a vehicle to review its price, photos, and specifications as a shopper.",
                        "For staff work, use the tools in the gear menu and search this documentation by the name of the tool."
                    })),

            new DocumentationSection("inventory-operations", "Inventory operations", "Use the staff inventory tools available to your role.", "bi-car-front",
                new DocumentationArticle("inventory-dashboard", MajordomeItem.InventoryDashboard, "Read the inventory dashboard",
                    "Use the charts to narrow Inventory Detail. Inventory By Time Terms groups current vehicles added or updated during the selected period by days in inventory.",
                    new[] { "aging", "age", "days on lot", "trend", "metrics", "current stock", "sold vehicles", "counts" },
                    new[] {
                        "Open Dashboard and review Inventory By Status, Inventory By Time Terms, and the status trend chart.",
                        "Use the chart filters to focus on the vehicles you need, then read Inventory Detail with the applied filters in view.",
                        "Remove filters you no longer need before comparing the grid with the overall totals."
                    }),
                new DocumentationArticle("inventory-dashboard-location-code", DashboardPermission.LocationCode, "Filter the dashboard by Location Code",
                    "Inventory By Location Code groups current vehicles added or updated during the selected period by location.",
                    new[] { "location code", "location totals", "location chart", "lot code", "location filter" },
                    new[] {
                        "Open Dashboard and select a reporting period.",
                        "Select a location in the Inventory By Location Code chart or legend to filter the Inventory Detail grid.",
                        "Clear the location filter to restore the unfiltered view."
                    }),
                new DocumentationArticle("edit-vehicle", MajordomeItem.Inventory, "Add or edit a vehicle",
                    "Use Majordome to create an inventory record or correct vehicle details and pricing.",
                    new[] { "new vehicle", "add stock", "edit car", "tasks", "stock number", "VIN", "price", "change vehicle price", "update vehicle price", "odometer", "mileage" },
                    new[] {
                        "Open Majordome. For a new vehicle, choose Add inventory from the Actions menu. For an existing vehicle, search by stock number and select Edit inventory from its Tasks menu.",
                        "Confirm the stock number and VIN. If you decode the VIN in the editor, check the details it fills against the actual vehicle.",
                        "Review odometer, status, and prices before saving. Reopen the record to confirm the saved values."
                    }),
                new DocumentationArticle("vehicle-images-and-details", MajordomeItem.Inventory, "Manage photos, DataOne details, and stories",
                    "The vehicle's Tasks menu groups its image, equipment, and description actions.",
                    new[] { "gallery", "pictures", "photo upload", "missing photos", "equipment", "VIN decode", "story", "description", "specs" },
                    new[] {
                        "Find the vehicle by stock number and open Tasks. Under Images, choose Create to upload photos or Delete to remove stock photos. Open Details to check the gallery.",
                        "Under DataOne, choose Create to decode the VIN and save equipment and specifications. Choose Delete to clear saved specs. Open Details to review the result.",
                        "Under Story, choose Create to generate a vehicle description or Delete to remove the saved story. Review any generated story before relying on it."
                    },
                    "Confirm the stock number before removing photos, a story, or DataOne data."),
                new DocumentationArticle("inventory-upload", MajordomeItem.InventoryManagement, "Upload an inventory CSV",
                    "Preview the file in Management, review the changes, and confirm the final import result.",
                    new[] { "import", "inventory upload", "batch", "spreadsheet", "feed", "data file", "SetToUpload", "validation errors", "bulk inventory" },
                    new[] {
                        "Open Management, choose Upload inventory, and select the inventory CSV. Check that rows you intend to import have SetToUpload set to Y.",
                        "Review the preview counts and row details. Correct any reported validation errors in the CSV, then choose the updated file.",
                        "If the preview matches the intended changes, select Start. Wait for the final result before checking vehicles or retrying."
                    },
                    "Check the import history and affected stock numbers if a request is interrupted. Those records help establish whether the upload took effect."),
                new DocumentationArticle("inventory-import-history", MajordomeItem.InventoryManagement, "Review import history and restore a snapshot",
                    "Use Management to check what an upload changed and identify the immediately previous inventory snapshot.",
                    new[] { "rollback", "roll back", "undo upload", "restore inventory", "inventory date", "import log", "revert CSV", "latest upload" },
                    new[] {
                        "In Management, select an upload date and review its added, updated, sold, or current vehicles.",
                        "For an approved rollback, select Roll back this upload on the latest upload. In the dialog, check the upload date, restore date, and vehicle count before confirming.",
                        "After a restore, verify the current snapshot and spot-check the affected stock numbers."
                    },
                    "A rollback removes the latest upload from history and makes the immediately previous inventory snapshot current."),
                new DocumentationArticle("inventory-price-history", MajordomeItem.Inventory, "Check vehicle price history",
                    "Price History shows recorded retail and internet price changes for a vehicle when data is available.",
                    new[] { "price dropped", "pricing history", "retail price", "internet price", "price changes", "stock history" },
                    new[] {
                        "Find the stock number in the Majordome inventory grid.",
                        "Select View in the Price History column when the button is available. Check the dates and the retail and internet price series.",
                        "Verify the current displayed price on the vehicle record or its public listing."
                    })),

            new DocumentationSection("appraisal-research", "Vehicle research", "Find instructions for your vehicle research tools.", "bi-graph-up-arrow",
                new DocumentationArticle("decode-a-vin", MajordomeItem.VinDecoder, "Decode a vehicle VIN",
                    "Vindecoder looks up vehicle specifications and equipment by VIN using the selected provider.",
                    new[] { "vindecoder", "VIN report", "vehicle identification number", "decode", "DataOne", "MarketCheck", "factory equipment", "trim" },
                    new[] {
                        "Open Vindecoder and choose DataOne or MarketCheck.",
                        "Enter the 17-character VIN and select Decode VIN. Check for a transcription error if the app rejects it. VINs do not use I, O, or Q.",
                        "Review the reported year, make, model, trim, and equipment against the vehicle. Provider coverage varies."
                    }),
                new DocumentationArticle("research-vehicle-value", MajordomeItem.Appraisal, "Research a vehicle's market value",
                    "The Appraisal workspace uses a VIN, mileage, and market area to research pricing and comparable vehicles.",
                    new[] { "appraise", "valuation", "market value", "wholesale", "retail", "comps", "comparables", "ZIP", "radius", "odometer" },
                    new[] {
                        "In Appraisal, choose Individual and enter the VIN, odometer miles, ZIP code, and radius in miles.",
                        "Select Research price. Review the market overview and comparables for the vehicle you entered.",
                        "Compare trim, mileage, and distance before settling on a resale assumption. If matches are sparse, try a wider radius and check the new results."
                    }),
                new DocumentationArticle("calculate-auction-bid", MajordomeItem.Appraisal, "Calculate an auction bid limit",
                    "The maximum hammer bid estimates what you can pay while meeting your profit target after the modeled auction fee and transport.",
                    new[] { "auction", "auction fee", "calculator", "hammer bid", "maximum bid", "break even", "transport", "profit", "resale", "bid cap" },
                    new[] {
                        "Research the vehicle in Appraisal, then review the auction panel's expected resale price.",
                        "Check the auction fee, transport, profit target, and bid increment assumptions before using the maximum hammer bid.",
                        "Enter your current bid if you want to compare the investment and estimated profit at that amount."
                    },
                    "Account for repairs and holding costs in your own buying decision. The displayed maximum-bid profit excludes these expenses."),
                new DocumentationArticle("batch-appraisal", MajordomeItem.Appraisal, "Appraise multiple auction vehicles",
                    "Use a PDF or CSV auction list to build a shortlist from several vehicles at once.",
                    new[] { "multiple", "bulk appraisal", "auction list", "run list", "batch", "PDF", "CSV", "shortlist", "stop after current" },
                    new[] {
                        "Switch Appraisal to Multiple, then confirm the ZIP code and radius for the run.",
                        "Drop or select an auction PDF or CSV and review the file summary. The upload accepts up to 10 MB and 100 vehicles.",
                        "Select Appraise all and review the Auction shortlist and any row errors. Use Stop after current if you need to end the run early."
                    })),

            new DocumentationSection("website-content", "Website content", "Manage content that customers see on the site.", "bi-pencil-square",
                new DocumentationArticle("schedule-website-alert", MajordomeItem.Announcements, "Schedule a website alert",
                    "Alerts are useful for holiday hours, closures, or another time-sensitive message on the site.",
                    new[] { "announcement", "notice", "banner", "popup", "holiday closure", "holiday hours", "start date", "end date", "active" },
                    new[] {
                        "Open Alerts and create or edit an announcement. Add a clear title and the message customers should see.",
                        "Set the Start Date and End Date, then check Type, Display, Target, and the Active switch.",
                        "Save the announcement and check the intended public page during the scheduled window."
                    },
                    "If the alert is missing, first check its Active switch, dates, and target."),
                new DocumentationArticle("publish-blog-post", MajordomeItem.Blogs, "Write and publish a blog post",
                    "Use Blogs to prepare an article, preview its media, and control when customers can see it.",
                    new[] { "new post", "article", "blog", "draft", "publish", "unpublish", "media", "video", "image preview" },
                    new[] {
                        "Open Blogs and create or edit a post. Enter a title and the body, and review any image or video in the editor preview.",
                        "Leave Published off while preparing a draft. Turn it on when the post is ready, then save.",
                        "Open the public Blog page and check the listing and article on desktop and mobile."
                    }),
                new DocumentationArticle("manage-featured-offer", MajordomeItem.Specials, "Publish or retire a special",
                    "Use Specials to edit the offer card and control whether it appears on the public site.",
                    new[] { "promotion", "featured offer", "deal", "specials", "card content", "hide offer", "unpublish" },
                    new[] {
                        "Open Specials and create or edit an offer. Add a title, write the details in Card content, and insert approved images as needed.",
                        "Turn on Published and select Save special when the offer is ready. Turn Published off and save to retire the offer.",
                        "Review the public Specials page and the offer detail to check the text and images."
                    }),
                new DocumentationArticle("update-staff-profile", MajordomeItem.Employees, "Update an employee profile",
                    "Keep the public staff page current with the correct position, contact details, photo, and active status.",
                    new[] { "employees", "team", "staff page", "staff member", "headshot", "job title", "employee photo", "inactive" },
                    new[] {
                        "Open Employees and create or edit a staff member. Check the name, position, and approved work contact details.",
                        "Add a photo and review its preview. Set Active to match whether the profile should appear publicly.",
                        "Save or create the record and verify the result on Our staff."
                    })),

            new DocumentationSection("customer-tools", "Customer tools", "Search inventory, explore vehicle details, compare listings, and use Ask GTX.", "bi-chat-dots",
                new DocumentationArticle("search-public-inventory", null, "Search inventory results (SRP)",
                    "The public Inventory page is the search results page (SRP). Search, filter, and sort available vehicles before opening an individual listing.",
                    new[] { "SRP", "search results page", "inventory results", "find a car", "available vehicles", "filter inventory", "make", "model", "body style", "search vehicle", "public listing", "sort by price" },
                    new[] {
                        "Open Inventory. Enter a term such as a make or model in Search within results, or select a make to see its model options.",
                        "Use filters such as Year, Body, Miles, or Price to narrow the list. Clear filters and broaden the search if there are no matches.",
                        "On desktop, use Sort by to order results and Views to change the card layout. Open a vehicle card to see its detail page."
                    }),
                new DocumentationArticle("vehicle-details", null, "Explore a vehicle detail page (VDP)",
                    "The vehicle detail page (VDP) brings together a listing's price, stock number, photos, specifications, and dealership actions.",
                    new[] { "VDP", "vehicle details", "vehicle detail page", "vehicle description page", "vehicle listing", "transparent price", "documentary fee", "photo gallery", "CARFAX", "vehicle history", "schedule test drive", "stock number", "VIN" },
                    new[] {
                        "Open a vehicle from Inventory. Confirm the stock number and VIN at the top, then check mileage and Transparent Price. When an internet price is listed, Transparent Price includes the documentary fee shown beneath it.",
                        "Use Details to review the vehicle overview and equipment. Select Photos when available, then select an image to enlarge it.",
                        "Select CARFAX to open the vehicle history report. Use Contact us or Schedule test drive to ask about this vehicle or arrange a visit.",
                        "Copy the detail page address from your browser to share this specific listing. Include the stock number when asking the dealership about it."
                    },
                    "Photo, equipment, and vehicle story coverage varies by listing."),
                new DocumentationArticle("compare-vehicles", null, "Compare vehicles side by side",
                    "Select two to four vehicles on the public Inventory page to compare their available details.",
                    new[] { "comparison", "compare cars", "side by side", "compare models", "vehicle comparison", "equipment differences" },
                    new[] {
                        "Use the Compare control on each vehicle card you want to include.",
                        "Open the comparison from the selection bar. Use the stock number to confirm each column is the intended vehicle.",
                        "Remove or replace vehicles from the selection bar to refine the comparison."
                    },
                    "Vehicle equipment and specifications depend on the data available for each listing."),
                new DocumentationArticle("use-ask-gtx", null, "Search with Ask GTX",
                    "Ask GTX can find available stock, combine vehicle filters, and open dealership pages.",
                    new[] { "chatbot", "AI", "natural language", "customer chat", "vehicle cards", "DataOne search", "heated seats", "open a page" },
                    new[] {
                        "Open Ask GTX. Try a specific request such as \"Show me red automatic vehicles with 6 cylinders under $25,000.\"",
                        "Use the returned vehicle cards to review matches and open listings. For navigation, try \"Take me to the financing application.\"",
                        "If equipment results look sparse, try removing one constraint. Detailed equipment searches depend on DataOne coverage."
                    },
                    "Confirm price and availability with the dealership before relying on a chatbot response.")),

            new DocumentationSection("administration", "Site administration", "Work with your site administration tools.", "bi-gear",
                new DocumentationArticle("manage-role-access", MajordomeItem.Roles, "Manage roles and menu permissions",
                    "Use Roles to edit a site's role password and control which staff tools that role can open.",
                    new[] { "permissions", "RBAC", "access denied", "reset password", "create role", "grant", "log in as", "crew messages" },
                    new[] {
                        "Open Roles and choose New or edit an existing role. Review the role's Menu access switches and enable the tools it needs.",
                        "Enter and confirm a password for a new role. Leave the password blank on an existing role when changing its menu access only.",
                        "Save the role and confirm that its staff menu matches the intended access."
                    },
                    "When you change a password, follow the editor's requirements and share it through the approved staff channel."),
                new DocumentationArticle("update-dealership-hours", MajordomeItem.Profile, "Update dealership details and business hours",
                    "Use Profile to maintain contact information, showroom details, weekly hours, and appraisal research defaults.",
                    new[] { "opening hours", "closing hours", "closed", "schedule", "dealership phone", "address", "contact details", "company profile", "research radius" },
                    new[] {
                        "Open Profile. Update the relevant fields under Company & contact or Location & research.",
                        "Under Business hours, set Opens and Closes for each day or turn on Closed for days without hours.",
                        "Select Save profile, then verify the public hours and contact details."
                    }),
                new DocumentationArticle("configure-connected-services", MajordomeItem.Services, "Review connected service settings",
                    "Services groups the integration settings used by features such as the chatbot, VIN tools, and market research.",
                    new[] { "integration", "API", "credentials", "provider", "configuration", "refresh models", "OpenAI", "service settings" },
                    new[] {
                        "Open Services and identify the integration used by the feature you are checking.",
                        "Review the available settings and save any approved change on that service's card.",
                        "Test the affected workflow after saving. If it fails, record the provider name and the exact error message."
                    },
                    "Keep provider credentials out of screenshots and issue reports."),
                new DocumentationArticle("manage-chatbot-commands", MajordomeItem.ChatBotCommands, "Create a chatbot navigation command",
                    "Chat Bot maps a recognizable phrase to a site navigation action, with access checks for staff pages.",
                    new[] { "chat bot", "CB commands", "command wizard", "phrase", "action key", "navigation", "shortcuts", "audit" },
                    new[] {
                        "Open Chat Bot on desktop and add a command. Enter a short, distinct phrase and choose Choose action.",
                        "Select a public or staff action and review the destination and access requirement.",
                        "Save the command. Test the exact phrase in Ask GTX and confirm the destination opens for the intended role."
                    }),
                new DocumentationArticle("inspect-sitemap", MajordomeItem.Sitemap, "Inspect sitemap entries",
                    "Sitemap Viewer shows which public pages and stock links are included in the generated sitemap.",
                    new[] { "sitemap XML", "indexing", "SEO", "missing link", "public URLs", "vehicle URLs", "generated date" },
                    new[] {
                        "Open Sitemap and check the generation timestamp, shown in UTC.",
                        "Search by stock number, make, model, or route. Open the matching URL to verify the destination.",
                        "If a stock URL is missing, check the vehicle record and whether its public listing is available."
                    })),

            new DocumentationSection("troubleshooting", "Troubleshooting", "Narrow down access and listing problems before reporting them.", "bi-life-preserver",
                new DocumentationArticle("missing-menu-or-access", null, "A staff tool is missing or says login is required",
                    "Check the current session and the role's access to the specific tool.",
                    new[] { "login required", "access denied", "cannot log in", "can't login", "expired session", "missing menu", "missing menu item", "forbidden", "locked out" },
                    new[] {
                        "On a desktop computer, sign in again with the password for the intended role and reopen the tool from the staff menu.",
                        "If the tool is still missing, give the administrator the role name and tool name so they can review menu permissions.",
                        "If the page shows a permission error after sign-in, include the page path and what you were trying to do."
                    }),
                new DocumentationArticle("listing-missing-or-outdated", null, "A public listing is missing or looks outdated",
                    "Check the public inventory results and vehicle detail page for the exact stock number.",
                    new[] { "car not showing", "stale inventory", "missing stock", "wrong price", "sold car", "404", "wrong photo", "listing issue" },
                    new[] {
                        "Clear the public Inventory search and filters, then search for the exact stock number.",
                        "Open the vehicle detail page if it is available. Confirm the stock number and recheck the affected value or photo.",
                        "If the issue remains, report the stock number, the page URL, and the displayed and expected values."
                    }),
                new DocumentationArticle("check-health-and-report", MajordomeItem.Health, "Check site health and report a problem",
                    "Use Health to check live site status and identify any affected provider.",
                    new[] { "error", "incident", "outage", "support", "diagnostics", "health check", "500", "503", "service unavailable" },
                    new[] {
                        "Return to the missing or failing step and record the page path, time and time zone, current role, and exact message.",
                        "Open Health. Check the Live status timestamp and the tile for the affected provider, if shown.",
                        "Send the details and the expected result to your administrator. Add the stock number for inventory issues and redact customer data or credentials."
                    }))
        });
    }
}
