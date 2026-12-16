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
        CONSTRAINT PK_SessionAcquisition PRIMARY KEY NONCLUSTERED (EventId)
    );

    CREATE UNIQUE CLUSTERED INDEX CX_SessionAcquisition_StartedUtc_EventId
        ON dbo.SessionAcquisition (StartedUtc, EventId);
END;

COMMIT TRANSACTION;
