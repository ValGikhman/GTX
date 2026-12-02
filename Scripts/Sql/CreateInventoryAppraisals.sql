-- Run on the GTX database before deploying inventory appraisal history.
-- This migration is safe to run again.

SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.InventoryAppraisals', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.InventoryAppraisals
    (
        Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_InventoryAppraisals PRIMARY KEY,
        Stock NVARCHAR(10) COLLATE Latin1_General_100_BIN2 NOT NULL,
        Vin VARCHAR(17) COLLATE Latin1_General_100_BIN2 NOT NULL,
        AppraisedAtUtc DATETIME2(3) NOT NULL CONSTRAINT DF_InventoryAppraisals_AppraisedAtUtc DEFAULT (SYSUTCDATETIME()),
        EstimatedPrice DECIMAL(18,2) NULL,
        SuggestedPrice DECIMAL(18,2) NOT NULL,
        Miles INT NOT NULL,
        Zip VARCHAR(5) NOT NULL,
        Radius INT NOT NULL,
        ReportJson NVARCHAR(MAX) NULL,

        CONSTRAINT CK_InventoryAppraisals_Prices CHECK (SuggestedPrice > 0 AND (EstimatedPrice IS NULL OR EstimatedPrice > 0)),
        CONSTRAINT CK_InventoryAppraisals_Miles CHECK (Miles BETWEEN 0 AND 2000000),
        CONSTRAINT CK_InventoryAppraisals_Radius CHECK (Radius BETWEEN 1 AND 500)
    );

    CREATE INDEX IX_InventoryAppraisals_VehicleHistory
        ON dbo.InventoryAppraisals (Stock, Vin, AppraisedAtUtc DESC, Id DESC);
END
ELSE IF COL_LENGTH(N'dbo.InventoryAppraisals', N'ReportJson') IS NULL
BEGIN
    ALTER TABLE dbo.InventoryAppraisals ADD ReportJson NVARCHAR(MAX) NULL;
END;

COMMIT TRANSACTION;
