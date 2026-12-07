# Higgsfield AI: стоит ли нам на неё переходить

Дата: 2026-12-07. Повод: канал «Фон Барон» пишет, что его ролики сделаны в Higgsfield AI.

**Итог: не переходим.** Платформа — удобная оболочка над чужими моделями плюс несколько своих инструментов. Надпись «сделано в Higgsfield» на канале — партнёрская реклама. Модели те же, что у нас на WaveSpeed, и по той же цене. Качество эталона создают сценарий, голос и монтаж, а не платформа.

## 1. Что это такое

- **Компания.** Основатель — бывший руководитель Snap, корни в Казахстане. Оценка $1,3 млрд (январь 2026). Рост около $300 млн выручки за 11 месяцев. Рост во многом дала платная реклама у блогеров.
- **Чужие модели под одной кнопкой.** Kling, Veo, Seedance, Sora, MAGI-2 и ещё больше 50 моделей.
- **Свои инструменты:**
  - Soul и Soul ID — картинки и постоянная внешность героя;
  - Speak — говорящий герой из картинки и звука;
  - Lipsync Studio — губы под звук;
  - DoP — готовые движения камеры;
  - Shorts Studio — шортс до 2 минут с ведущим-аватаром.

## 2. Сайт и API — это два разных продукта

| | Сайт (подписка) | API |
|---|---|---|
| Оплата | Starter $19 / 270 кредитов, Plus $59 / 1200, Ultra $129 / 3000 в месяц | Отдельный счёт, оплата за секунду видео, пополнение от $5, бесплатного уровня нет |
| «Безлимит» | Есть, но запросы ставятся в очередь. Платные кредитами идут сразу | Нет. Кредиты и безлимит подписки в API не действуют |
| Автоматизация | Нет: только руками в браузере | Да: ключ, Python и TypeScript SDK, вебхуки |
| Speak | 20–50 кредитов за ролик (по стороннему обзору), то есть ~$0,9–2,2 | Есть ручка `v1/speak/higgsfield`. Speak v2 — ролики по 5, 10 или 15 с. Цену без аккаунта не узнать |
| Shorts Studio | 15 с базово — 90 кредитов (~$4), 2 мин высокое качество — 1920 кредитов (~$83–94) | Не нашёл в API |

**Для сравнения у нас:**
- MAGI-2 стоит $0,08/с и там, и на WaveSpeed;
- губы через InfiniteTalk на WaveSpeed — $0,15–0,60 за 10 с звука;
- у WaveSpeed есть бесплатная смета до запуска (`/model/price`). У Higgsfield такого не нашёл.

Наша оценка ролика «как у эталона» — около $14 за минуту, то есть ~$28 за 2 минуты. Shorts Studio за те же 2 минуты дороже втрое, и это формат «ведущий-аватар», а не наш мультфильм с диалогом.

## 3. Что говорят люди

**Хорошее (G2, обзоры):**
- много моделей в одном месте;
- готовые движения камеры;
- удобно новичку.

**Плохое (Trustpilot ~4,0 из 3000+ отзывов, Reddit в пересказе обзоров):**
- «безлимит» тормозят очередью;
- цены в кредитах за 3 месяца выросли в 2–6 раз;
- отменённую генерацию не возвращают;
- кредиты не переносятся на следующий месяц;
- спорят из-за возврата денег за автопродление;
- поддержка в основном автоматическая.

**Скандалы:**
- Август 2026: блогеры (Matti Haapoja, Kold) получили волну критики за рекламу Higgsfield без пометки.
- Forbes: в программе Earn (платят авторам за ролики) были задержки выплат и мошенничество. Аккаунт компании в X блокировали. Через сервис делали расистские ролики.
- Qazinform: обвинения в мошенничестве и ответная реакция.
- Есть отдельный сайт критиков — higgsfieldsucks.com.

## 4. Делают ли так же другие

Да, формат массовый. Конкретного списка каналов «как Барон» поиск не дал, но косвенных признаков много:
- **Dreamina (CapCut)** продаёт готовую страницу «два героя в одной сцене».
- **Кейс Invideo:** анимированный эпизод с двумя героями — 164 сгенерированных клипа, в монтаж вошёл 41. Даже профессионалы выбрасывают 3 клипа из 4. Наш судья и «ворота качества» должны делать то же сами.
- **Genra:** при нынешнем качестве ИИ рассказ голосом за кадром работает лучше, чем плотный диалог. Это за наш формат «Объяснение»: голос — главная дорожка.
- **Канал «Boring History»:** почти полностью автоматический, около $60 за видео.

**Риск YouTube.**
- С июля 2025 действует правило о «неаутентичном контенте».
- В январе 2026 YouTube удалил 16 каналов с 35 млн подписчиков.
- В июле 2026 правило уточнили: без монетизации остаются шаблонные однотипные ролики, «неприятный» контент и фальшивые ИИ-«эксперты».

**Вывод для нас.** Наш знаток-герой должен быть явно мультяшным персонажем, а не выдавать себя за настоящего эксперта. Факты — со ссылками (это шаг А3 в `roadmap-supergoal.md`). Ролики не должны быть однотипными: нужны разные темы, свой авторский взгляд и проверка качества.

## 5. Что делаем

1. **Остаёмся на WaveSpeed.** Те же модели и цены, плюс бесплатная смета, которой у Higgsfield нет.
2. **Сайт Higgsfield не автоматизируется.** Безлимит и Shorts Studio есть только руками, в API их нет.
3. **API Higgsfield — только как кандидат в проверку губ.** Speak можно включить в проверку губ (~$1,70) как ещё одного участника рядом с InfiniteTalk, OmniHuman и Pruna. Это нужно только если владелец захочет: отдельный аккаунт, пополнение от $5, цену узнаем уже в кабинете.
4. **Партнёрка Higgsfield (В8 в `roadmap-supergoal.md`) — по желанию владельца.** Бесплатные кредиты там работают только на сайте, студии они не помогут.

## Источники

- Компания: [TechCrunch](https://techcrunch.com/2026/01/15/ai-video-startup-higgsfield-founded-by-ex-snap-exec-lands-1-3b-valuation), [Wikipedia](https://en.wikipedia.org/wiki/Higgsfield_AI), [Qazinform](https://qazinform.com/news/scam-claims-and-backlash-hit-kazakhstans-ai-unicorn-higgsfield-b311a7).
- Цены: [Krea](https://www.krea.ai/blog/higgsfield-pricing-explained-2026-unlimited-credits-and-real-monthly-costs), [Higgsfield: гид по ценам](https://geo.higgsfield.ai/higgsfield-ai-pricing-guide), [Techpresso](https://academy.techpresso.co/reviews/is-higgsfield-worth-it), [Promptowy](https://promptowy.com/en/higgsfield-ai/), [Sume](https://www.sume.com/articles/higgsfield-pricing).
- Shorts Studio: [блог Higgsfield](https://higgsfield.ai/blog/higgsfield-introduces-shorts-studio).
- API: [справка Higgsfield](https://higgsfield.ai/creator-hub/help-center/integrations/what-is-the-higgsfield-api), [changelog](https://docs.higgsfield.ai/changelog), [apiframe](https://apiframe.ai/guides/higgsfield-api-guide), [bitroot](https://bitroot.org/blog/2026-09-21-higgsfield-api-guide-how-to-integrate-50-models-fo/), [omidsaffari](https://omidsaffari.com/blog/higgsfield-api-pricing), [Segmind: Speak v2](https://www.segmind.com/models/higgsfield-speech2video/api).
- Отзывы: [Trustpilot](https://uk.trustpilot.com/review/higgsfield.ai?page=4), [G2](https://g2.com/products/higgsfield/reviews), [higgsfieldsucks.com](https://higgsfieldsucks.com/).
- Скандалы: [Forbes](https://www.forbes.com.au/news/innovation/racist-videos-and-payment-problems-the-dark-side-of-this-ai-startups-super-fast-growth/), [Dataconomy](https://dataconomy.com/2026/08/21/youtube-creators-face-backlash-over-ai-partnership-with/), [TechBriefly](https://techbriefly.com/2026/08/21/youtube-creators-face-backlash-over-ai-partnership-with/).
- Похожие проекты: [Dreamina](https://dreamina.capcut.com/th-th/ai-video/two-character-ai-animation), [Invideo](https://invideo.io/faq/can-a-2-person-team-produce-a-professional-animated/), [Genra](https://dev.to/genra_ai/how-to-create-ai-animated-stories-complete-guide-to-ai-storytelling-videos-in-2026-i1j).
- Правила YouTube: [Tubefilter](https://www.tubefilter.com/2026/07/13/youtube-inauthentic-content-monetization-policy-update/), [Search Engine Journal](https://www.searchenginejournal.com/youtubes-ai-slop-problem-and-how-marketers-can-compete/567297/), [The Next Web](https://thenextweb.com/news/youtube-ai-slop-crackdown-faceless-creators-collateral-damage), [Tech Times](https://www.techtimes.com/articles/320629/20260715/youtube-wiped-35m-subscribers-over-ai-slop-now-its-judging-your-taste.htm).
