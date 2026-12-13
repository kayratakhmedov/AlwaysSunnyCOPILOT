# Звуковая библиотека Sunny Studio

Сценарист выбирает шумы из закрытого словаря (`server/soundDesign.ts`), а монтаж
подкладывает файлы отсюда под голос с приглушением (ducking). Модель звук не
выдумывает: если файла нет, журнал заказа пишет «нет в sound/library: …», и
выпуск собирается без этого шума.

## Как назвать файлы

- Фон локации: `ambience_<место>.wav` — `ambience_workshop`, `ambience_atelier`,
  `ambience_courtyard`, `ambience_bazaar`, `ambience_classroom`, `ambience_corridor`,
  `ambience_library`, `ambience_shop`, `ambience_street`, `ambience_home`,
  `ambience_hospital`, `ambience_stadium`, `ambience_office`. Заглушки hospital, stadium,
  office, street синтезирует `python3 tools/make_ambience.py` (FFmpeg, своя лицензия);
  запись CC0 с тем же именем их заменяет. Студия приводит фон к −27 дБ и приглушает под голосом.
  Длина 20–60 с, без речи, без ярко различимых событий (зацикливается).
- Синхронные шумы: `<тег>.wav` (или .mp3/.ogg/.flac), 0.3–3 с:
  `brush_stroke`, `ceramic_set_down`, `ceramic_tap`, `paper_rustle`, `page_turn`,
  `pencil_write`, `eraser`, `fabric_slide`, `scissors_cut`, `tape_measure`,
  `wood_saw`, `hammer_tap`, `door_open`, `door_close`, `footsteps`, `ball_bounce`,
  `plastic_bottle`, `zipper`, `keys`, `phone_notification`, `phone_typing`,
  `cup_set_down`, `tea_pour`, `coins`, `receipt_print`, `bag_rustle`,
  `chair_scrape`, `laugh_short`, `sigh`.

## Где взять бесплатно и легально

Только записи с лицензией CC0 или собственные: Freesound (фильтр «Creative
Commons 0»), Sonniss GDC Bundle (бесплатные архивы, роялти-фри), записи на
телефон в реальной мастерской/махалле — это лучший вариант для узнаваемого
Узбекистана. Источник и лицензию каждого файла записывайте в `SOURCES.md`.
