@echo off
setlocal EnableExtensions

rem Release gate (plan 42, section B): run before every commit that changes VERSION,
rem and only after the whole gate run has passed on the same tree.

for %%I in ("%~dp0..") do set "WYND_ROOT=%%~fI"
cd /d "%WYND_ROOT%"

echo [test] web check, check:ui, lint, test, build
cd /d "%WYND_ROOT%\web"
call npm run check
if errorlevel 1 exit /b 1
call npm run check:ui
if errorlevel 1 exit /b 1
rem Сторож пересборки Настольного: вшитый интерфейс в exe замораживается,
rem и без этой проверки окно оставалось на старой оболочке после выпусков
rem сервера (так «Что нового» застряло на 0.59). Маркер пишет
rem scripts\build-desktop.bat после успешной сборки окна.
call npm run check:desktop-embed
if errorlevel 1 exit /b 1
rem Сторож пересборки Мастерской: её exe вшивает свой frontend/dist, и правка
rem общих компонентов/стилей без пересборки окна оставляла старые экраны.
rem Маркер пишут scripts\build-workshop.bat и build-workshop-linux.sh.
call npm run check:workshop-embed
if errorlevel 1 exit /b 1
call npm run lint
if errorlevel 1 exit /b 1
call npm run test
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1

rem web/dist must exist before Go inspects go:embed on a clean checkout.
cd /d "%WYND_ROOT%"
echo [test] go vet ./...
go vet ./...
if errorlevel 1 exit /b 1

echo [test] go test ./...
go test ./...
if errorlevel 1 exit /b 1

echo [test] go build ./cmd/wynd
go build -o "%TEMP%\wynd-gate.exe" ./cmd/wynd
if errorlevel 1 exit /b 1
del /q "%TEMP%\wynd-gate.exe" 2>nul

echo [test] desktop gate
call "%WYND_ROOT%\scripts\test-desktop.bat"
if errorlevel 1 exit /b 1

echo [test] OK
exit /b 0
