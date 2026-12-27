using System.Net;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using SqlAnalyzer;
using Xunit;

namespace SqlAnalyzerTests;

public sealed class ObservabilityAndHardeningTests
{
    [Fact]
    public void ParserMetricsRendersValidPrometheusFormatAndEnforcesBoundedCardinality()
    {
        var metrics = new ParserMetrics();

        var emptyOutput = metrics.RenderPrometheus();
        Assert.Contains("# TYPE analyze_requests_total counter", emptyOutput, StringComparison.Ordinal);
        Assert.Contains("# TYPE analyze_duration_seconds histogram", emptyOutput, StringComparison.Ordinal);
        Assert.Contains("# TYPE analyze_errors_total counter", emptyOutput, StringComparison.Ordinal);
        Assert.Contains("analyze_duration_seconds_count 0\n", emptyOutput, StringComparison.Ordinal);

        metrics.RecordAnalysis(150, isValid: true, TimeSpan.FromMilliseconds(12.5));
        metrics.RecordAnalysis(150, isValid: true, TimeSpan.FromMilliseconds(4));
        metrics.RecordAnalysis(999, isValid: false, TimeSpan.FromMilliseconds(100));
        metrics.RecordError("empty_sql");
        metrics.RecordError("arbitrary_unbounded_user_input");

        var rendered = metrics.RenderPrometheus();
        Assert.Contains("analyze_requests_total{compatibility_level=\"150\",valid=\"true\"} 2\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_requests_total{compatibility_level=\"unsupported\",valid=\"false\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.DoesNotContain("999", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_duration_seconds_bucket{le=\"0.005\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_duration_seconds_bucket{le=\"0.025\"} 2\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_duration_seconds_bucket{le=\"0.1\"} 3\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_duration_seconds_bucket{le=\"+Inf\"} 3\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_duration_seconds_count 3\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_errors_total{reason=\"empty_sql\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_errors_total{reason=\"other\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.DoesNotContain("arbitrary_unbounded_user_input", rendered, StringComparison.Ordinal);
    }

    [Fact]
    public void CorrelationHelperPreservesValidRequestIdsAndReplacesInvalidOrInjectedValues()
    {
        const string validUuid = "11111111-1111-4111-8111-111111111111";
        Assert.Equal(validUuid, CorrelationHelper.ResolveRequestId(validUuid));
        Assert.Equal("req_abc-123.4", CorrelationHelper.ResolveRequestId("req_abc-123.4"));

        var generatedFromNull = CorrelationHelper.ResolveRequestId(null);
        Assert.True(Guid.TryParse(generatedFromNull, out _));

        var generatedFromInjection = CorrelationHelper.ResolveRequestId("abc\r\nInjected: true");
        Assert.True(Guid.TryParse(generatedFromInjection, out _));
        Assert.DoesNotContain("\n", generatedFromInjection, StringComparison.Ordinal);

        var generatedFromSpaces = CorrelationHelper.ResolveRequestId("bad request id");
        Assert.True(Guid.TryParse(generatedFromSpaces, out _));

        var generatedFromOverlong = CorrelationHelper.ResolveRequestId(new string('a', 129));
        Assert.True(Guid.TryParse(generatedFromOverlong, out _));
    }

    [Fact]
    public void CorrelationHelperValidatesW3CTraceparentAndNormalizesRoutes()
    {
        const string validTraceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
        Assert.Equal(validTraceparent, CorrelationHelper.ResolveTraceparent(validTraceparent));
        Assert.Equal(validTraceparent, CorrelationHelper.ResolveTraceparent(validTraceparent.ToUpperInvariant()));
        Assert.Null(CorrelationHelper.ResolveTraceparent("not-a-traceparent"));
        Assert.Null(CorrelationHelper.ResolveTraceparent(null));

        Assert.Equal("/analyze", CorrelationHelper.NormalizeRoute(new PathString("/analyze")));
        Assert.Equal("/health", CorrelationHelper.NormalizeRoute(new PathString("/health")));
        Assert.Equal("/health/live", CorrelationHelper.NormalizeRoute(new PathString("/health/live")));
        Assert.Equal("/metrics", CorrelationHelper.NormalizeRoute(new PathString("/metrics")));
        Assert.Equal("/other", CorrelationHelper.NormalizeRoute(new PathString("/unknown/secret")));
    }

    [Theory]
    [InlineData(null, 8081)]
    [InlineData("", 8081)]
    [InlineData("http://+:8081", 8081)]
    [InlineData("http://0.0.0.0:9090", 9090)]
    [InlineData("http://*:8082;http://[::]:8083", 8082)]
    [InlineData("http://[::]:8095", 8095)]
    [InlineData("not-a-url", 8081)]
    public void HealthCheckRunnerResolvesPortFromAspNetCoreUrls(string? urls, int expectedPort)
    {
        Assert.Equal(expectedPort, HealthCheckRunner.ResolvePort(urls));
    }

    [Fact]
    public async Task HealthCheckRunnerReturnsZeroOn200AndOneOnFailureOrException()
    {
        using var okHandler = new StubHttpMessageHandler(static _ => new HttpResponseMessage(HttpStatusCode.OK));
        using var failHandler = new StubHttpMessageHandler(static _ => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
        using var throwHandler = new StubHttpMessageHandler(static _ => throw new HttpRequestException("connection refused"));

        Assert.Equal(0, await HealthCheckRunner.RunAsync("http://+:8081", okHandler));
        Assert.Equal(1, await HealthCheckRunner.RunAsync("http://+:8081", failHandler));
        Assert.Equal(1, await HealthCheckRunner.RunAsync("http://+:8081", throwHandler));
    }

    [Theory]
    [InlineData(null, 25)]
    [InlineData("", 25)]
    [InlineData("10", 10)]
    [InlineData("1", 1)]
    [InlineData("300", 300)]
    public void ParserOptionsResolvesAnalyzeTimeout(string? rawSeconds, int expectedSeconds)
    {
        Assert.Equal(TimeSpan.FromSeconds(expectedSeconds), ParserOptions.ResolveAnalyzeTimeout(rawSeconds));
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("0")]
    [InlineData("-5")]
    [InlineData("301")]
    public void ParserOptionsRejectsInvalidAnalyzeTimeout(string rawSeconds)
    {
        Assert.Throws<InvalidOperationException>(() => ParserOptions.ResolveAnalyzeTimeout(rawSeconds));
    }

    [Theory]
    [InlineData(null, 2)]
    [InlineData("", 2)]
    [InlineData("1", 1)]
    [InlineData("4", 4)]
    [InlineData("16", 16)]
    public void ParserOptionsResolvesMaxConcurrentAnalyses(string? rawCount, int expectedCount)
    {
        Assert.Equal(expectedCount, ParserOptions.ResolveMaxConcurrentAnalyses(rawCount));
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("0")]
    [InlineData("-1")]
    [InlineData("17")]
    public void ParserOptionsRejectsInvalidMaxConcurrentAnalyses(string rawCount)
    {
        Assert.Throws<InvalidOperationException>(() => ParserOptions.ResolveMaxConcurrentAnalyses(rawCount));
    }

    [Fact]
    public async Task AnalysisConcurrencyLimiterBoundsWaitersAndReleasesItsSlot()
    {
        var options = new ParserOptions(TimeSpan.FromSeconds(1)) { MaxConcurrentAnalyses = 1 };
        using var limiter = new AnalysisConcurrencyLimiter(options);

        await limiter.WaitAsync(CancellationToken.None);

        using var waitingCts = new CancellationTokenSource(TimeSpan.FromMilliseconds(100));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => limiter.WaitAsync(waitingCts.Token));

        limiter.Release();
        await limiter.WaitAsync(CancellationToken.None);
        limiter.Release();
    }

    [Fact]
    public async Task ReleaseSlotWhenCompletedHoldsSlotUntilTimedOutAnalysisActuallyFinishes()
    {
        var options = new ParserOptions(TimeSpan.FromSeconds(1)) { MaxConcurrentAnalyses = 1 };
        using var limiter = new AnalysisConcurrencyLimiter(options);
        var backgroundTask = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await limiter.WaitAsync(CancellationToken.None);

        AnalysisEndpoints.ReleaseSlotWhenCompleted(limiter, backgroundTask.Task);

        // While the abandoned task is still running the slot must remain occupied.
        using var waitingCts = new CancellationTokenSource(TimeSpan.FromMilliseconds(100));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => limiter.WaitAsync(waitingCts.Token));

        backgroundTask.SetResult();
        await limiter.WaitAsync(CancellationToken.None);
        limiter.Release();
    }

    [Fact]
    public async Task ReleaseSlotWhenCompletedReleasesFaultedTasksAndObservesTheirException()
    {
        var options = new ParserOptions(TimeSpan.FromSeconds(1)) { MaxConcurrentAnalyses = 1 };
        using var limiter = new AnalysisConcurrencyLimiter(options);
        var faulted = Task.FromException(new InvalidOperationException("boom"));
        await limiter.WaitAsync(CancellationToken.None);

        AnalysisEndpoints.ReleaseSlotWhenCompleted(limiter, faulted);

        await limiter.WaitAsync(CancellationToken.None);
        limiter.Release();
        Assert.True(faulted.IsFaulted);
    }

    [Fact]
    public async Task AnalysisEndpointReturnsStructuredErrorContract()
    {
        var service = new AnalysisService();
        var metrics = new ParserMetrics();
        var options = new ParserOptions(TimeSpan.FromSeconds(1));
        using var limiter = new AnalysisConcurrencyLimiter(options);
        var result = await AnalysisEndpoints.Analyze(
            new AnalyzeRequest("   ", 150),
            service,
            metrics,
            options,
            limiter,
            new DefaultHttpContext(),
            NullLogger<AnalysisService>.Instance,
            CancellationToken.None);

        var statusResult = Assert.IsAssignableFrom<IStatusCodeHttpResult>(result);
        Assert.Equal(StatusCodes.Status400BadRequest, statusResult.StatusCode);
        var valueResult = Assert.IsAssignableFrom<IValueHttpResult>(result);
        var json = System.Text.Json.JsonSerializer.Serialize(valueResult.Value);
        Assert.Contains("\"code\":\"EMPTY_SQL\"", json, StringComparison.Ordinal);
        Assert.Contains("\"message\":", json, StringComparison.Ordinal);
    }

    [Fact]
    public async Task AnalysisEndpointsReturnsGatewayTimeoutWhenConcurrencyQueueExceedsDeadline()
    {
        var service = new AnalysisService();
        var metrics = new ParserMetrics();
        var options = new ParserOptions(TimeSpan.FromMilliseconds(100)) { MaxConcurrentAnalyses = 1 };
        using var limiter = new AnalysisConcurrencyLimiter(options);
        await limiter.WaitAsync(CancellationToken.None);
        try
        {
            var queuedCtx = new DefaultHttpContext();
            var queuedResult = await AnalysisEndpoints.Analyze(
                new AnalyzeRequest("SELECT 1;", 150),
                service,
                metrics,
                options,
                limiter,
                queuedCtx,
                NullLogger<AnalysisService>.Instance,
                CancellationToken.None);

            Assert.Equal(StatusCodes.Status504GatewayTimeout, Assert.IsAssignableFrom<IStatusCodeHttpResult>(queuedResult).StatusCode);
            Assert.Contains("analyze_errors_total{reason=\"timeout\"} 1\n", metrics.RenderPrometheus(), StringComparison.Ordinal);
        }
        finally
        {
            limiter.Release();
        }
    }

    [Fact]
    public async Task AnalysisEndpointsHandlesValidationSuccessCancellationAndNeverStoresSqlInContext()
    {
        var service = new AnalysisService();
        var metrics = new ParserMetrics();
        var options = new ParserOptions(TimeSpan.FromSeconds(25));
        using var limiter = new AnalysisConcurrencyLimiter(options);
        var logger = NullLogger<AnalysisService>.Instance;

        var emptyCtx = new DefaultHttpContext();
        var emptyResult = await AnalysisEndpoints.Analyze(new AnalyzeRequest("   ", 150), service, metrics, options, limiter, emptyCtx, logger, CancellationToken.None);
        Assert.Equal(StatusCodes.Status400BadRequest, Assert.IsAssignableFrom<IStatusCodeHttpResult>(emptyResult).StatusCode);

        var largeCtx = new DefaultHttpContext();
        var largeResult = await AnalysisEndpoints.Analyze(new AnalyzeRequest(new string('A', 1_000_001), 150), service, metrics, options, limiter, largeCtx, logger, CancellationToken.None);
        Assert.Equal(StatusCodes.Status413PayloadTooLarge, Assert.IsAssignableFrom<IStatusCodeHttpResult>(largeResult).StatusCode);

        var badCompatCtx = new DefaultHttpContext();
        var badCompatResult = await AnalysisEndpoints.Analyze(new AnalyzeRequest("SELECT 1;", 999), service, metrics, options, limiter, badCompatCtx, logger, CancellationToken.None);
        Assert.Equal(StatusCodes.Status400BadRequest, Assert.IsAssignableFrom<IStatusCodeHttpResult>(badCompatResult).StatusCode);

        using var cancelledCts = new CancellationTokenSource();
        cancelledCts.Cancel();
        var cancelledCtx = new DefaultHttpContext();
        var cancelledResult = await AnalysisEndpoints.Analyze(new AnalyzeRequest("SELECT 1;", 150), service, metrics, options, limiter, cancelledCtx, logger, cancelledCts.Token);
        Assert.Equal(499, Assert.IsAssignableFrom<IStatusCodeHttpResult>(cancelledResult).StatusCode);

        const string secretSql = "SELECT 'SUPER_SECRET_SQL_BODY_DO_NOT_LOG' AS SecretCol;";
        var okCtx = new DefaultHttpContext();
        var okResult = await AnalysisEndpoints.Analyze(new AnalyzeRequest(secretSql, 150), service, metrics, options, limiter, okCtx, logger, CancellationToken.None);
        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(okResult).StatusCode);
        Assert.Equal(secretSql.Length, okCtx.Items[CorrelationHelper.SqlLengthItemKey]);
        Assert.Equal(150, okCtx.Items[CorrelationHelper.CompatibilityLevelItemKey]);
        Assert.DoesNotContain(okCtx.Items.Values, value => value?.ToString()?.Contains("SUPER_SECRET_SQL_BODY", StringComparison.Ordinal) == true);

        var rendered = metrics.RenderPrometheus();
        Assert.Contains("analyze_errors_total{reason=\"empty_sql\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_errors_total{reason=\"payload_too_large\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_errors_total{reason=\"unsupported_compatibility_level\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_errors_total{reason=\"client_cancelled\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_requests_total{compatibility_level=\"150\",valid=\"true\"} 1\n", rendered, StringComparison.Ordinal);
    }

    private sealed class StubHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(responder(request));
    }
}
