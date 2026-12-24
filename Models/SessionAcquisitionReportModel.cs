using System;
using System.Collections.Generic;

namespace GTX.Models
{
    public sealed class SessionAcquisitionReportModel
    {
        public DateTime StartDate { get; set; }
        public DateTime EndDate { get; set; }
        public string TimeZoneId { get; set; } = "UTC";
        public string Error { get; set; }
        public long TotalSessions { get; set; }
        public long GoogleAdsSessions { get; set; }
        public long MetaAdsSessions { get; set; }
        public IReadOnlyList<SessionAcquisitionFacetCount> BrowserTotals { get; set; } = Array.Empty<SessionAcquisitionFacetCount>();
        public IReadOnlyList<SessionAcquisitionFacetCount> DeviceTotals { get; set; } = Array.Empty<SessionAcquisitionFacetCount>();
        public IReadOnlyList<SessionAcquisitionFacetCount> CountryTotals { get; set; } = Array.Empty<SessionAcquisitionFacetCount>();
        public IReadOnlyList<SessionAcquisitionTrendPoint> Trend { get; set; } = Array.Empty<SessionAcquisitionTrendPoint>();
        public IReadOnlyList<SessionAcquisitionReportRow> Rows { get; set; } = Array.Empty<SessionAcquisitionReportRow>();
        public bool HasMore { get; set; }
    }

    public sealed class SessionAcquisitionFacetCount
    {
        public string Label { get; set; }
        public long Sessions { get; set; }
    }

    public sealed class SessionAcquisitionTrendPoint
    {
        public DateTime LocalDate { get; set; }
        public string TrafficChannel { get; set; }
        public long Sessions { get; set; }
    }

    public sealed class SessionAcquisitionReportRow
    {
        public Guid ExampleEventId { get; set; }
        public DateTime LocalDate { get; set; }
        public string TrafficChannel { get; set; }
        public string Source { get; set; }
        public string LandingPath { get; set; }
        public string LandingStock { get; set; }
        public long Sessions { get; set; }
    }

    public sealed class SessionAcquisitionDetailsModel
    {
        public Guid ExampleEventId { get; set; }
        public string TimeZoneId { get; set; } = "UTC";
        public int Page { get; set; }
        public bool HasNext { get; set; }
        public IReadOnlyList<SessionAcquisitionVisit> Visits { get; set; } = Array.Empty<SessionAcquisitionVisit>();
    }

    public sealed class SessionAcquisitionVisit
    {
        public DateTimeOffset StartedLocal { get; set; }
        public string ReferrerHost { get; set; }
        public string Medium { get; set; }
        public string Campaign { get; set; }
        public string CampaignId { get; set; }
        public string Evidence { get; set; }
        public string Browser { get; set; }
        public string BrowserMajorVersion { get; set; }
        public string OperatingSystem { get; set; }
        public string DeviceType { get; set; }
        public string Language { get; set; }
        public string ClientIp { get; set; }
        public string Country { get; set; }
        public string NetworkProvider { get; set; }
        public string Content { get; set; }
        public string Term { get; set; }
    }
}
