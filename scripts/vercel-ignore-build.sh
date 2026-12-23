#!/bin/bash
# Нужна ли сборка Vercel (ignoreCommand в vercel.json): 0 — пропустить, 1 — собирать.
# Пропускаются изменения, которые не попадают в приложение: документация, проверки, миграции, GitHub Actions.
# Сравнение — с последним успешным деплоем; если его нет в неполной копии репозитория, собираем.
[ -n "$VERCEL_GIT_PREVIOUS_SHA" ] || exit 1
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . \
  ':(exclude,glob)**/*.md' ':(exclude)scripts' ':(exclude)supabase' ':(exclude).github' ':(exclude).antigravity' \
  || exit 1
