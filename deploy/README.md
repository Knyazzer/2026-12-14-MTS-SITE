# Деплой Радио МТС

Для переноса на PostgreSQL, Redis и WebSocket используйте [инструкцию перехода и автодеплоя](runtime/production.md). Ниже описана прежняя установка с SQLite и её таймер.

Сайт [Радио МТС](https://radiomts.ru/) работает на сервере `194.58.111.62`. Nginx передаёт запросы приложению на `127.0.0.1:18191`. Участники входят по коду из письма на рабочую почту. [Кабинет редактора](https://radiomts.ru/admin) доступен по паролю.

## Первичная настройка VPS

1. Создать `/srv/mts-site` с каталогами `releases`, `backups` и пустым bare Git-репозиторием `source.git`.
2. Установить `release.sh` как `/usr/local/sbin/mts-deploy`, `poll.py` как `/usr/local/lib/mts-site/poll.py`, `compose.yaml` как `/srv/mts-site/compose.yaml`. Файлы должны принадлежать `root`.
3. Создать `/srv/mts-site/deploy.env` с `MTS_BIND_PORT=18191`. В `/srv/mts-site/runtime.env` задать `MTS_PUBLIC_ORIGIN=https://radiomts.ru` и случайный `MTS_EDITOR_PASSWORD` длиной от 6 символов. Для входа по почте задать `MTS_PARTICIPANT_SMTP_URL` и `MTS_PARTICIPANT_MAIL_FROM`. Оба файла должны иметь права `0600`. В `/admin` редактор вводит только свой пароль.
4. Настроить Nginx с проксированием на loopback и передачей исходного `Host`. Для загрузки PDF в кабинете задать `client_max_body_size 10m` или больше для маршрутов `/admin/api/documents/`. Выпустить сертификат для `radiomts.ru` и `www.radiomts.ru`. Оставить доступ к ACME на порту 80. Настроить перенаправление с HTTP и `www` на `https://radiomts.ru` с сохранением пути и параметров. Проверить конфигурацию Nginx и продление сертификата.
5. Создать GitHub environment `production` только для `master`. Обязательный reviewer — владелец. После слияния workflow `Deploy MTS production` отмечает SHA как одобренный. В соседнем workflow должны пройти тесты и проверка Docker-образа.
6. Установить `mts-release.service` и `mts-release.timer` в `/etc/systemd/system`, выполнить `systemctl daemon-reload` и `systemctl enable --now mts-release.timer`. Таймер читает статус обоих workflow для текущего `master` через публичный API GitHub. Базовые проверки на VPS выполняются командой `systemctl start mts-release.service` и в журнале этой службы.

## Выпуск и откат

Скрипт собирает одобренную вершину `master`. Контейнер запускается от непривилегированного пользователя, хранит SQLite в томе `mts-site_site-data` и проверяет готовность по `/healthz`. SHA фактического релиза записывается в `/srv/mts-site/.release`. Перед обновлением сервис останавливается для резервного копирования тома. При неуспешном запуске скрипт восстанавливает прежний образ с тем же томом. Файл копии не должен применяться автоматически поверх новых данных.

Для первого выпуска или восстановления дождитесь успешной проверки и подтверждения environment, затем запустите службу вручную. После выкладки сверьте SHA, `healthy` контейнера и HTTPS домена. Само завершение workflow фиксирует одобрение. Факт выкладки подтверждает VPS.
