@echo off
chcp 65001 >nul
title SHINY CLEAN - خادم المنظومة
echo ============================================
echo   SHINY CLEAN - تشغيل خادم المنظومة المحلي
echo ============================================
echo افتح المتصفح على العنوان: http://localhost:3000
echo ولأجهزة الشبكة الداخلية: http://^<IP-الحاسوب^>:3000
echo.
node --no-warnings server.mjs
pause
