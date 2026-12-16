# Саныч RNP — журнал восстановления (16.12.2026)
Рабочая книга: https://docs.google.com/spreadsheets/d/1kdeQ-N80Ul0WvekuPxM1QS8FRz0I3g5eOpsgcK0g9Ls/edit
Сохранена полная нативная копия: https://docs.google.com/spreadsheets/d/1wbUuuLVe1AasxrM-pIRNEVIkJPVPQM10tFtWQDKqjd0/edit

Только магазин sanych_wb; не менять AIR/Хозяюшку/Ozon. Не раскрывать API-токены.

Исходный снимок:
- Матрица 01_Дни обрывалась в строке 1429; 19 уникальных nmID, последний день 29.11.
- Источник 90_SM_Факт_Дни — 10927 строк с данными, 107 уникальных nmID, до 14.12.
- Месячная/недельная матрицы недообновлены; 01_RNP зависит от 01_Дни.
- Рабочий Apps Script ID 15tH3jwOa5hKJFahIyPX5AIXO7KRf1O4jusfDfPIdX6KeH_GqMUC71hNT; рабочий web app deployment AKfycbyU_OXpFYqvBx0KDuGCgEHsnzkts_fnJzVe8DM8crRDD1A_fr5DqOfVfW_PYJriaXU_jw @636.
- Live SELLMONITOR_GITHUB_WORKER.js VERSION github-worker-1.3.159. В GitHub исходник старее (github-worker-1.3.131) — НЕ перезаливать старый!
- Предыдущий сбой null spreadsheet на summary_week исправлен live v159 (skip null log).
- Ошибка validation period-specific verified != total_archive_rows исправлена только для sanych в workflow коммитами 377a587, 00af041.
- Автозапуски GitHub 49762339005 и 49762385343 выявили следующий корневой сбой: WB_RNP_SANYCH_AXIS_ARCHIVE_MISSING. Live code line ~9392 требует несуществующий архив 'Архив_01_Дни_до_сверки_25.10.2026'. Имеются другие архивы и полная копия книги.
- Следующий шаг: сделать отсутствующий исторический архив необязательным только в секции Sanych; НЕ создавать фиктивный архив; защитить текущую ось дат и обработать восстановление дат и SKU из фактов. Тестировать node --check; обновить именно действующее развертывание; выполнить targeted rnp_day_2026_12_14_14 и контрольное чтение.
- Критерий завершения: сверка 107+ nmID в матрице, дата до источника, дневная/недельная/месячная матрицы, дубли/формулы, фактическое автосрабатывание по расписанию.
Статус на момент создания журнала: резервная копия и проверка кода сделаны; целевая матрица ЕЩЁ НЕ восстановлена.
