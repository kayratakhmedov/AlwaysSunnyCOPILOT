---
name: watch-video
description: Watch a video with picture and sound (a YouTube short or one of our episodes) and understand how it is made — exact cuts, per-shot frames with the words heard, and Gemini's second-by-second comparison with a reference. Use when the owner asks to look at, analyse or compare videos, or before changing the studio's format, script, edit or animation rules.
---

# Смотреть видео: картинка, звук, склейки

Claude не принимает видео и звук напрямую. Поэтому «смотрим» тремя способами сразу. Все три бесплатные: WaveSpeed и Claude не вызываются.

1. **Gemini смотрит видео целиком, с картинкой и звуком.** Публичную ссылку YouTube он читает сам, ничего не скачивается. Локальный файл загружается в Gemini Files API и удаляется оттуда через 48 ч.

   ```bash
   # облачная сессия: NODE_USE_ENV_PROXY=1 ... --proxy-keys
   npx tsx tools/watch_video.mts compare <эталон: ссылка или mp4> <наш mp4> --out <файл.md> [--fps 2]
   npx tsx tools/watch_video.mts ask <ссылка или mp4> [...] --prompt <файл или текст> --out <файл.md>
   ```

   `compare` — готовая рубрика из 10 разделов:
   - первые 3 секунды;
   - что нового зритель получает каждые 5 с;
   - причины склеек;
   - голос;
   - губы и брак;
   - картинка;
   - история;
   - признаки нейрослопа;
   - 10 проверяемых правил;
   - переделка нашего ролика в грамматике эталона.

2. **ffmpeg находит точные склейки, и строится раскадровка** (только для локального файла):

   ```bash
   python3 tools/video_strip.py <video.mp4> --out <папка> [--threshold 0.12]
   ```

   На выходе:
   - `sheet_NN.png` — по 8 планов на лист: первый, средний и последний кадр плана, время, длина и слова за план (из `.srt` рядом с видео или `--srt`);
   - `shots.md` — список склеек и статистика.

   Для наших роликов (одна локация, плавные переходы) порог 0,12. Для эталонов — 0,3.

3. **Смотреть листы самому** (инструмент Read на PNG) и сверять с выводами Gemini.

## Как доверять результату

- **Точные цифры** (длина, число планов, медиана) — только из ffmpeg.
- **У Gemini оценки «на глаз» плавают между прогонами.** Например, губы эталона он называл то «хлопанием», то «точными фонемами». Вывод принимаем, только если он совпал в двух прогонах или подтверждён кадрами.
- **Кадры эталона с YouTube в облачной сессии не скачать.** Хосты видео Google закрыты сетью, установку yt-dlp запретил классификатор. Для эталона остаётся Gemini по ссылке. Владелец может прислать mp4 файлом или подключить свой компьютер.

## Где лежат наши ролики

- Готовый выпуск: `<STUDIO_DATA_DIR>/orders/<order>/video-uz.mp4` (или `video-ru.mp4`), субтитры там же — `subtitles-uz.srt`.
- Бесплатная симуляция: `<out>/orders/<order>/video-uz.mp4` и `<out>/report.md`.
- Этих файлов нет в git, они только в той среде, где делались.
