/*
    Run against the GTX database after applying CreateSessionAcquisition.sql.
    Edit the two dates to choose a UTC reporting window. The default covers
    today and the previous 29 calendar days. The end date is exclusive.
*/

DECLARE @TodayUtc DATE = CONVERT(DATE, SYSUTCDATETIME());
DECLARE @StartDateUtc DATE = DATEADD(DAY, -29, @TodayUtc);
DECLARE @EndDateUtcExclusive DATE = DATEADD(DAY, 1, @TodayUtc);

IF @StartDateUtc >= @EndDateUtcExclusive
    THROW 51000, 'The start date must precede the exclusive end date.', 1;

SELECT
    CONVERT(DATE, StartedUtc) AS [DateUtc],
    [Source],
    [Medium],
    Campaign,
    CampaignId,
    LandingPath,
    Evidence,
    COUNT_BIG(*) AS [Sessions]
FROM dbo.SessionAcquisition
WHERE StartedUtc >= @StartDateUtc
    AND StartedUtc < @EndDateUtcExclusive
GROUP BY CONVERT(DATE, StartedUtc), [Source], [Medium], Campaign, CampaignId, LandingPath, Evidence
ORDER BY [DateUtc] DESC, [Sessions] DESC, [Source], [Medium], Campaign, CampaignId, LandingPath, Evidence;
