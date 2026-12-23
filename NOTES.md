# ShadowSRS

> **Категория:** Веб  
> **Статус:** Опубликовано на GitHub Pages (без VPN, бесплатно)  
> **Стек:** Next.js 16 static export + TypeScript + Tailwind + FSRS + Edge Natural MP3 audio

## Суть проекта
Персональное веб-приложение для изучения слов по интервальному повторению (FSRS) с предгенерированной озвучкой Edge Natural (`en-US-GuyNeural`). Перенесено с Vercel (пауза лимитов) на бесплатный GitHub Pages (`https://syava420.github.io/shadow-srs/`), работает без VPN.

## Запуск / установка
- Локально: из папки `shadow-srs` → `npm run dev` (или статическая сборка `npm run build` в `out/`).
- Прод: ветка `gh-pages` (GitHub Pages legacy build, `.nojekyll`), URL: `https://syava420.github.io/shadow-srs/` (работает без VPN, бесплатно, без пауз).

## Полезные заметки
- Активная стартовая колода: `LiveSpeedy — Топ-100 слов` (`src/data/live-speedy-100.json`), озвучка лежит локально в `public/audio/ls-001.mp3` … `ls-100.mp3` (~986 КБ, 0 мс, работает офлайн).
- Бэкап старой базы (3 348 карточек с телефона, `shadow-srs.vercel.app`) сохранён **только локально** в `backups/old-3348-backup-2026-12-23.json` (в `.gitignore`).
- `src/app/api/` и `src/app/manifest.ts` удалены ради чистого `output: 'export'`; используется статический `public/manifest.json` и относительные пути (`./`).
- Firebase Firestore (`live-notes-f5886`) сейчас возвращает `permission-denied` — приложение тихо работает в `localStorage` без спама в консоль. Для синхронизации между ПК и телефоном нужно включить авторизацию/правила в Firebase Console.
- Учитывать `DATA_PROTECTION_POLICY.md` и `AGENTS.md` при доработках.
