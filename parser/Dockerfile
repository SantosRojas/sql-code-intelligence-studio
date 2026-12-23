FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY SqlAnalyzer.csproj ./
RUN dotnet restore SqlAnalyzer.csproj
COPY . ./
RUN dotnet publish SqlAnalyzer.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app/publish ./
USER $APP_UID
EXPOSE 8081
ENTRYPOINT ["dotnet", "SqlAnalyzer.dll"]
