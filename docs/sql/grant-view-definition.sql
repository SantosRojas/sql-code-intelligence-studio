/*
  Ejecutar por un DBA en cada base de datos que SQL Intelligence Studio debe leer.
  El login/usuario debe existir previamente.
  No concede SELECT sobre tablas ni EXECUTE sobre procedimientos.
*/
USE [NombreDeLaBase];
GO
GRANT CONNECT TO [sql_intelligence_reader];
GRANT VIEW DEFINITION TO [sql_intelligence_reader];
GO
