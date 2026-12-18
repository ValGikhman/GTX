-- Run on the target GTX application database before enabling session logging there.
-- Rerunning this script preserves existing records.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.SessionAcquisition', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SessionAcquisition (
        EventId uniqueidentifier NOT NULL,
        StartedUtc datetime2(3) NOT NULL,
        LandingPath nvarchar(512) NOT NULL,
        LandingStock nvarchar(50) NULL,
        ReferrerHost nvarchar(253) NULL,
        [Source] nvarchar(253) NOT NULL,
        Medium nvarchar(64) NOT NULL,
        Campaign nvarchar(128) NULL,
        CampaignId nvarchar(128) NULL,
        Content nvarchar(128) NULL,
        Term nvarchar(128) NULL,
        Evidence nvarchar(32) NOT NULL,
        Browser nvarchar(64) NULL,
        BrowserMajorVersion nvarchar(12) NULL,
        OperatingSystem nvarchar(64) NULL,
        DeviceType nvarchar(16) NULL,
        [Language] nvarchar(32) NULL,
        ClientIp varchar(45) NULL,
        CountryCode varchar(2) NULL,
        Region nvarchar(100) NULL,
        City nvarchar(120) NULL,
        NetworkProvider nvarchar(200) NULL,
        CONSTRAINT PK_SessionAcquisition PRIMARY KEY NONCLUSTERED (EventId)
    );

    CREATE UNIQUE CLUSTERED INDEX CX_SessionAcquisition_StartedUtc_EventId
        ON dbo.SessionAcquisition (StartedUtc, EventId);
END
ELSE
BEGIN
    IF COL_LENGTH(N'dbo.SessionAcquisition', N'LandingStock') IS NULL
        ALTER TABLE dbo.SessionAcquisition ADD LandingStock nvarchar(50) NULL;

    IF COL_LENGTH(N'dbo.SessionAcquisition', N'NetworkProvider') IS NULL
        ALTER TABLE dbo.SessionAcquisition ADD NetworkProvider nvarchar(200) NULL;
END;

IF COL_LENGTH(N'dbo.SessionAcquisition', N'TrafficChannel') IS NULL
BEGIN
    ALTER TABLE dbo.SessionAcquisition ADD TrafficChannel AS CONVERT(varchar(10),
        CASE
            WHEN Evidence IN (N'gclid', N'gbraid', N'wbraid')
                OR [Source] IN (N'google_ads', N'google-ads', N'google ads', N'googleads', N'adwords')
                OR ([Source] = N'google' AND Medium IN
                    (N'paid', N'cpc', N'ppc', N'cpm', N'cpa', N'cpv', N'paid_search', N'paid-search', N'paid search', N'display'))
                THEN 'google_ads'
            WHEN Evidence = N'fbclid' OR [Source] IN
                (N'meta', N'facebook', N'instagram', N'messenger', N'audience-network', N'threads', N'whatsapp',
                 N'meta_ads', N'facebook_ads', N'instagram_ads', N'meta ads', N'facebook ads', N'instagram ads',
                 N'meta-ads', N'facebook-ads', N'instagram-ads')
                THEN 'meta'
            ELSE 'other'
        END);
END;

COMMIT TRANSACTION;
