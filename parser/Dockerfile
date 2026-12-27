FROM mcr.microsoft.com/dotnet/sdk:11.0@sha256:d50f6bd1a60bcc7a16eb0ea542e5663a7ddba5308a35f106c53e5c4465873831 AS build
WORKDIR /src
COPY SqlAnalyzer.csproj ./
RUN dotnet restore SqlAnalyzer.csproj
COPY . ./
RUN dotnet publish SqlAnalyzer.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0@sha256:48d998547a4ababd526e52f9d11420393ca8671648025978813ec7f46feae8b4
WORKDIR /app
COPY --from=build /app/publish ./
USER $APP_UID
EXPOSE 8081
ENTRYPOINT ["dotnet", "SqlAnalyzer.dll"]
