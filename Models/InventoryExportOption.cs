using GTX.Common;

namespace GTX.Models {
    public sealed class InventoryExportOption {
        public InventoryExportProvider Provider { get; set; }
        public string Name { get; set; }
        public string FileName { get; set; }
        public string ContentType { get; set; }
        public bool DeliveryAvailable { get; set; }
    }
}
