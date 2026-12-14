@echo off
rem One-time setup on a new machine: database container, data, packages.
rem Needs Docker Desktop running and Node.js 20 or later. Then run "Start Discover demo (Banking).cmd".
setlocal enabledelayedexpansion
cd /d "%~dp0"
set NAME=bank-ops-postgres
set IMAGE=postgres:18-alpine
set VOLPATH=/var/lib/postgresql
set DUMP=banking_ops.dump

if not exist ".env" copy ".env.example" ".env" >nul
if not exist "real\.env" copy "real\.env.example" "real\.env" >nul
for /f "usebackq tokens=1,* delims==" %%a in ("real\.env") do set "%%a=%%b"

docker inspect %NAME% >nul 2>&1
if errorlevel 1 (
  echo Creating database container %NAME% on 127.0.0.1:%PGPORT% ...
  docker run -d --name %NAME% -p 127.0.0.1:%PGPORT%:5432 -e POSTGRES_USER=%PGUSER% -e POSTGRES_PASSWORD=%PGPASSWORD% -e POSTGRES_DB=%PGDATABASE% -v %NAME%-pgdata:%VOLPATH% %IMAGE% >nul || goto :fail
) else (
  docker start %NAME% >nul
)
echo Waiting for the database ...
:wait
docker exec %NAME% pg_isready -U %PGUSER% -d %PGDATABASE% >nul 2>&1
if errorlevel 1 ( timeout /t 2 >nul & goto :wait )

echo Restoring %DUMP% (a minute or two) ...
docker cp "db\%DUMP%" %NAME%:/tmp/%DUMP% || goto :fail
docker exec %NAME% pg_restore -U %PGUSER% -d %PGDATABASE% --clean --if-exists --no-owner /tmp/%DUMP%
docker exec %NAME% psql -U %PGUSER% -d %PGDATABASE% -c "ANALYZE" >nul

echo Installing packages ...
cd app && call npm ci --no-audit --no-fund || goto :fail
cd ..
echo.
echo Done. Sign in to AWS for the agent (aws sso login --profile forge), then run "Start Discover demo (Banking).cmd".
pause
exit /b 0
:fail
echo Setup failed. Is Docker Desktop running?
pause
exit /b 1
