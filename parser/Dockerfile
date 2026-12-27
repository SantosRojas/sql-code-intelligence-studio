FROM mcr.microsoft.com/dotnet/sdk:10.0@sha256:75e4e163eab3277548a21815b44d3ac4aef3ecfd86150ab7543ba9074555dc2e AS build
WORKDIR /src
COPY SqlAnalyzer.csproj ./
RUN dotnet restore SqlAnalyzer.csproj
COPY . ./
RUN dotnet publish SqlAnalyzer.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:11.0@sha256:7307feb1b08419ff3d001b9f0280fbc090f5ec31f8de3caddac5b460e9e284a9
WORKDIR /app
COPY --from=build /app/publish ./
USER $APP_UID
EXPOSE 8081
ENTRYPOINT ["dotnet", "SqlAnalyzer.dll"]
