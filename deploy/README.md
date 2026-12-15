# Деплой Радио МТС

Боевой сайт [radiomts.ru](https://radiomts.ru/) и [кабинет редактора](https://radiomts.ru/admin) работают в проекте Docker Compose `mts-prod`. Адреса `www.radiomts.ru` и `mts.knzteam.ru` перенаправляют на основной домен с сохранением пути и параметров.

Nginx передаёт HTTPS-запросы и WebSocket в локальный маршрутизатор на `127.0.0.1:18293`. Данные хранятся в PostgreSQL. Redis обслуживает сигналы, лимиты и кеш. Участники входят по коду из письма, редактор использует пароль. Подробности приведены в [описании сервисов и локальных тестов](runtime/README.md).

Для [связи с платформой поддержки](support/README.md) предусмотрен отдельный серверный адаптер. При первом подключении нужны действующий ключ и два включения в конфигурацию хостового Nginx.

## Боевой выпуск и проверка

Изменения в `dev` запускают CI. Владелец обновляет `master` через PR из `dev` и подтверждает выпуск в GitHub environment `production`. Таймер `mts-release.timer` на рабочем узле каждые две минуты проверяет `master`. Для новой ревизии служба сверяет результаты CI и подтверждение владельца. [Порядок выпуска, ограничения миграций и откат](runtime/production.md#автоматические-обновления)

Сверьте установленный SHA и состояние службы на боевом узле. Для проверки снаружи используйте точный путь `/healthz` без параметров.

```sh
cat /srv/mts-production/.release
systemctl is-active mts-release.timer
systemctl show mts-release.service -p Result -p ExecMainStatus
docker ps --filter label=com.docker.compose.project=mts-prod --format '{{.Names}} {{.Status}}'
curl --fail --silent --show-error https://radiomts.ru/healthz
```

Для отката сохраняйте текущую базу PostgreSQL. Копия SQLite, сделанная перед переходом, не содержит последующих записей.

## Архивная установка с SQLite

Ниже описаны прежние файлы `deploy/compose.yaml` и `deploy/release.sh`. На действующем сервере используется [установка из deploy/runtime](runtime/production.md). Не запускайте прежний таймер параллельно с рабочим.

### Первичная настройка прежнего VPS

1. Создать `/srv/mts-site` с каталогами `releases`, `backups` и пустым bare Git-репозиторием `source.git`.
2. Установить `release.sh` как `/usr/local/sbin/mts-deploy`, `poll.py` как `/usr/local/lib/mts-site/poll.py`, `compose.yaml` как `/srv/mts-site/compose.yaml`. Файлы должны принадлежать `root`.
3. Создать `/srv/mts-site/deploy.env` с `MTS_BIND_PORT=18191`. В `/srv/mts-site/runtime.env` задать `MTS_PUBLIC_ORIGIN=https://radiomts.ru` и случайный `MTS_EDITOR_PASSWORD` длиной от 6 символов. Для входа по почте задать `MTS_PARTICIPANT_SMTP_URL` и `MTS_PARTICIPANT_MAIL_FROM`. Оба файла должны иметь права `0600`. В `/admin` редактор вводит только свой пароль.
4. Настроить Nginx с проксированием на loopback и передачей исходного `Host`. Для загрузки PDF в кабинете задать `client_max_body_size 10m` или больше для маршрутов `/admin/api/documents/`. Выпустить сертификат для `radiomts.ru` и `www.radiomts.ru`. Оставить доступ к ACME на порту 80. Настроить перенаправление с HTTP и `www` на `https://radiomts.ru` с сохранением пути и параметров. Проверить конфигурацию Nginx и продление сертификата.
5. Создать GitHub environment `production` только для `master`. Обязательный reviewer — владелец. После слияния workflow `Deploy MTS production` отмечает SHA как одобренный. В соседнем workflow должны пройти тесты и проверка Docker-образа.
6. Установить `mts-release.service` и `mts-release.timer` в `/etc/systemd/system`, выполнить `systemctl daemon-reload` и `systemctl enable --now mts-release.timer`. Таймер читает статус обоих workflow для текущего `master` через публичный API GitHub. Базовые проверки на VPS выполняются командой `systemctl start mts-release.service` и в журнале этой службы.

### Выпуск и откат прежней версии

Скрипт собирает одобренную вершину `master`. Контейнер запускается от непривилегированного пользователя, хранит SQLite в томе `mts-site_site-data` и проверяет готовность по `/healthz`. SHA фактического релиза записывается в `/srv/mts-site/.release`. Перед обновлением сервис останавливается для резервного копирования тома. При неуспешном запуске скрипт восстанавливает прежний образ с тем же томом. Файл копии не должен применяться автоматически поверх новых данных.

Для первого выпуска или восстановления дождитесь успешной проверки и подтверждения environment, затем запустите службу вручную. После выкладки сверьте SHA, `healthy` контейнера и HTTPS домена. Само завершение workflow фиксирует одобрение. Факт выкладки подтверждает VPS.
