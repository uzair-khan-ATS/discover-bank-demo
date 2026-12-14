@echo off
rem ASCEND Discover - US banking demo.
rem Needs: Docker running (container bank-ops-postgres on port 5441) and "aws sso login --profile forge" for Ask Discover.
docker start bank-ops-postgres >nul 2>&1
cd /d "%~dp0app"
set NODE_OPTIONS=--dns-result-order=ipv4first --max-old-space-size=4096
start "" http://127.0.0.1:8730
node server.js
