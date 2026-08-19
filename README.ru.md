# WGTools

WGTools — открытая браузерная панель управления WireGuard-серверами на **Debian и Ubuntu**.

В одном self-hosted интерфейсе собраны установка и настройка WireGuard, несколько интерфейсов, клиенты и Site-to-site, маршрутизация/firewall, VPS Relay, мониторинг, резервное копирование, расписания доступа, Telegram и безопасное обновление приложения.

> **Важно по безопасности:** WGTools выполняет привилегированные сетевые операции, поэтому его службы работают от `root`. Встроенный веб-сервис по умолчанию использует HTTP на порту `8341`. Размещайте его в доверенной LAN/VPN или за HTTPS reverse proxy. Не пробрасывайте `8341` напрямую в Интернет.

[English README](README.md)

## Поддерживаемые системы

WGTools поддерживает **Debian и Ubuntu** с `apt` и `systemd`.

Установщик и проверка VPS Relay рассчитывают на стандартный стек Debian/Ubuntu: `iproute2`, `iptables`, `wg`/`wg-quick`, Python 3 и systemd. На чистой машине WireGuard можно установить прямо со страницы **Сервер**.

## Скриншоты

<details>
<summary><strong>Показать скриншоты WGTools</strong></summary>

<br>

### Создание первого пользователя

![Создание первого пользователя WGTools](docs/screenshots/first-user.png)

### Dashboard и переключатель интерфейсов

![Dashboard WGTools](docs/screenshots/dashboard.png)

### Сервер и несколько WireGuard-интерфейсов

![Управление сервером WGTools](docs/screenshots/server.png)

### Клиенты

![Клиенты WGTools](docs/screenshots/clients.png)

### Создание клиента

![Создание клиента WGTools](docs/screenshots/create-client.png)

### Настройки и резервные копии

![Настройки и backup WGTools](docs/screenshots/settings-backup.png)

</details>

> На скриншотах должны использоваться только тестовые данные. Никогда не публикуйте приватные ключи, реальные QR-коды клиентских конфигов или содержимое `.wgtbackup`.

## Основные возможности

### WireGuard-сервер и интерфейсы

- Установка WireGuard из UI на чистой Debian/Ubuntu машине.
- Создание первого сервера (`wg0`) с необязательным понятным **Display name**.
- Пул по умолчанию для первого интерфейса: `10.0.0.0/24`, адрес сервера `10.0.0.1/24`.
- Добавление независимых `wg1`, `wg2`, … с автоматическим предложением непересекающегося пула, свободного UDP-порта и policy table. При стандартной схеме для `wg1` предлагается `10.0.1.0/24`.
- Глобальный переключатель интерфейсов в верхней панели; Dashboard, Server, Clients и raw config работают с выбранным интерфейсом.
- Start / Restart / Stop выбранного WireGuard-интерфейса.
- Внутренние Relay-интерфейсы `wgrly*` скрыты из обычного пользовательского управления.

### Маршрутизация, NAT и firewall

- IPv4 forwarding и NAT/MASQUERADE.
- Uplink-интерфейс, gateway и локальная сеть.
- Необязательная отдельная таблица source policy routing для каждого WireGuard-интерфейса.
- Управляемые маршруты и Site-to-site сети.
- Серверные правила доступа с собственными тегами WGTools и синхронизацией live `iptables`.
- Raw-редактор `/etc/wireguard/<interface>.conf` с проверкой, backup и rollback.

### Клиенты и Site-to-site

- Обычные WireGuard-клиенты и Site-to-site peer'ы.
- Автоматическое предложение первого свободного VPN-адреса.
- Генерация `.conf` и QR-кода для WGTools-managed клиентов.
- Необязательный PresharedKey (PSK), включая безопасную ротацию PSK.
- DNS и PersistentKeepalive.
- Пресеты маршрутов: весь трафик, весь трафик кроме защищённых локальных сетей, VPN + локальные сети, только VPN и Custom.
- Исключения доступа к отдельным локальным IP/CIDR и серверная политика доступа.
- Группы клиентов с общими политиками/defaults и индивидуальными override'ами.
- Временные клиенты: 1/3/6 часов, 1 день или произвольная дата/время.
- Повторяющиеся расписания доступа по дням недели и времени, включая окна через полночь, например `22:00–06:00`.
- Обычные операции с peer'ами применяются через `wg syncconf` без перезапуска всего интерфейса.

### VPS Relay

WGTools может использовать публичный Debian/Ubuntu VPS как UDP Relay, если реальный WGTools/WireGuard-сервер находится за NAT или напрямую недоступен извне.

```text
WireGuard-клиент
      │ зашифрованные WireGuard-пакеты клиента
      ▼
Публичный VPS Relay Agent
      │ защищённый транспорт Home ↔ VPS
      ▼
WGTools / реальный WireGuard-сервер
      ├── локальные сети
      └── Интернет, если это разрешено политикой клиента
```

Relay является транспортом: он **не завершает клиентский WireGuard-туннель** и не превращается в отдельный VPN-шлюз для выхода в Интернет. Реальным WireGuard-сервером остаётся машина WGTools.

Возможности Relay:

- SSH preflight перед установкой: ОС, права, инструменты и свободные UDP-порты.
- Пароль и вставленный приватный SSH-ключ используются только для текущей операции и не сохраняются WGTools.
- Один Relay Agent хранит несколько изолированных tenant'ов для разных экземпляров WGTools.
- Один WGTools может иметь несколько VPS Relay и назначать клиенту конкретный Relay.
- Существующий Relay Agent не перезаписывается; для нового tenant автоматически выбираются свободные UDP-порты.
- Защищённый management/transport туннель и health-проверка.
- **Удалить VPS** отсоединяет Relay от текущего WGTools, но специально оставляет remote tenant на VPS для аварийного восстановления.
- Повторное добавление того же VPS умеет подключиться к существующему tenant, не создавая новый.
- Restore полной резервной копии может восстановить домашнюю сторону transport к сохранившемуся tenant на VPS.

### Dashboard и мониторинг

- Состояние WireGuard, адрес/порт выбранного интерфейса, peer'ы, handshake и RX/TX.
- CPU, RAM и скорость сети.
- 24-часовые графики с min/avg/max.
- Поиск по спискам peer'ов.

### Пользователи и Telegram

- Создание первого администратора и локальное управление пользователями WGTools.
- Пароли хранятся как salted PBKDF2-HMAC-SHA256 hashes.
- Необязательный Telegram Bot с allow-list числовых Telegram user ID.
- Через Telegram доступны статус, выбор интерфейса, создание/удаление клиента, повторная выдача config/QR и Start/Restart/Stop WireGuard.

### Аудит

- **Настройки → Аудит** открывает журнал с поиском: дата/время, источник/пользователь, действие, объект и результат.
- Для действий из web-панели сохраняется локальный пользователь WGTools. Для действий Telegram показывается `@username`, если он есть, и обязательно числовой Telegram user ID.
- В аудит попадают создание/удаление клиентов через Telegram и Start/Stop/Restart WireGuard; полезные ошибки и запрещённые изменяющие действия тоже фиксируются, а навигация по меню и просмотр статусов журнал не засоряют.
- История подключений WireGuard хранит имя клиента, время и endpoint IP при подключении после заметного перерыва или смене IP.
- Срок хранения — 30 дней, дополнительный защитный лимит — 10 000 записей.
- Пароли, приватные ключи WireGuard, PSK, Telegram Bot token, Relay `control_token`, SSH credentials, полные client config и QR в аудит не записываются.

### Резервное копирование и восстановление

WGTools использует два уровня backup:

1. **Автоматическая история конфигурации** перед изменяющими конфиг операциями.
2. **Полная переносимая `.wgtbackup`** для миграции/аварийного восстановления.

Полная `.wgtbackup` может содержать:

- конфиги всех обнаруженных WireGuard-интерфейсов и их running/stopped state;
- SQLite WGTools с пользователями, настройками и записями VPS Relay;
- managed-client metadata, приватные клиентские ключи и PSK;
- группы, расписания/сроки действия и Display name интерфейсов;
- настройки/токен Telegram, если он настроен;
- sysctl-состояние forwarding;
- controller/tenant identity Relay, management token и домашний transport private key, необходимые для подключения к сохранившемуся remote tenant.

Файловая система удалённого VPS внутрь `.wgtbackup` не копируется. Для бесшовного аварийного восстановления Relay Agent/tenant должен продолжать существовать на VPS.

> `.wgtbackup` содержит секреты. Храните такой файл как пароль или приватный SSH-ключ и никогда не прикладывайте его к публичному issue.

### Обновления

WGTools периодически проверяет metadata последнего **стабильного GitHub Release** в фоне; результат кэшируется на шесть часов. При появлении новой версии в левой панели появляется заметное уведомление. Нажатие открывает **Настройки → О программе**.

Само обновление всегда **только по подтверждению администратора**. WGTools не устанавливает обновления молча. При подтверждении:

1. создаётся полная `.wgtbackup`;
2. создаётся отдельный rollback-архив текущего приложения/systemd/helper;
3. скачивается source archive выбранного официального GitHub Release;
4. проверяются версия, обязательные файлы и базовый синтаксис;
5. обычный installer запускается отдельной transient systemd-задачей;
6. веб-сервис перезапускается;
7. при ошибке WGTools пытается автоматически вернуть предыдущую версию приложения.

## Быстрая установка

```bash
curl -fsSL https://raw.githubusercontent.com/KindMich/WGTools/main/install.sh | sudo bash
```

Bootstrap сначала определяет последний стабильный опубликованный GitHub Release, скачивает исходники именно этого релиза и запускает [`scripts/install.sh`](scripts/install.sh). Неопубликованный `main` сам по себе не устанавливается.

Откройте показанный установщиком адрес (обычно `http://IP-СЕРВЕРА:8341`) и создайте первого пользователя.

WireGuard специально не ставится молча bootstrap-скриптом. На чистом сервере используйте **Сервер → Установить WireGuard**.

### Проверить код до установки

```bash
git clone https://github.com/KindMich/WGTools.git
cd WGTools
less install.sh
less scripts/install.sh
less scripts/wgtools-helper
sudo ./scripts/install.sh
```

Установка конкретного публичного релиза:

```bash
git checkout v0.20.2
sudo ./scripts/install.sh
```

## Что устанавливается

| Путь | Назначение |
|---|---|
| `/opt/wgtools` | Исходники приложения и Python virtualenv |
| `/var/lib/wgtools` | SQLite, session secret, managed-client state, backup и домашние данные Relay |
| `/etc/wgtools/wgtools.env` | Runtime-настройки |
| `/usr/local/libexec/wgtools-helper` | Привилегированный helper веб-приложения |
| `/etc/systemd/system/wgtools*.service` | Web/Telegram/expiry службы WGTools |
| `/etc/wireguard/*.conf` | Пользовательские WireGuard-конфиги |
| `/var/lib/wgtools-relay` | Состояние VPS Relay Agent, если машина используется как Relay VPS |
| `/opt/wgtools-relay` | Код VPS Relay Agent, если машина используется как Relay VPS |

Отдельный Linux-пользователь не создаётся. Службы работают от root, потому что управляют WireGuard, маршрутизацией, firewall и защищёнными конфигурационными файлами.

## Сеть и приватность

В WGTools нет аналитики, рекламы или телеметрии, отправляемой разработчику проекта. Приложение не выгружает ваши WireGuard-ключи, peer list, локальную топологию, пользователей или traffic counters.

Ожидаемые исходящие соединения ограничены включёнными функциями:

- **GitHub:** bootstrap-установка, периодическая проверка metadata стабильного релиза и явно подтверждённое обновление.
- **Telegram:** только когда Telegram Bot включён.
- **APT repositories:** установка пакетов на Debian/Ubuntu.

Подробнее: [PRIVACY.md](PRIVACY.md) и [SECURITY.md](SECURITY.md).

## Удаление и полная очистка

### 1. Безопасное удаление только WGTools

Эту короткую команду оставляем видимой. Она удаляет web-приложение и службы WGTools, но сохраняет WireGuard и `/var/lib/wgtools`, чтобы конфигурацию сервера и состояние WGTools можно было использовать повторно:

```bash
sudo /opt/wgtools/scripts/uninstall.sh
```

<details>
<summary><strong>2. Полная очистка выделенного сервера WGTools + WireGuard</strong></summary>

> **Разрушительная операция.** Используйте только на машине, выделенной под WGTools. Команда удаляет WGTools, его службы/state/backup, все WireGuard-интерфейсы и конфиги на машине, локальные Relay-home transport, пакеты WireGuard и связанные файлы WGTools.

```bash
sudo bash <<'EOF'
set -e

systemctl disable --now wgtools-expiry.timer 2>/dev/null || true
systemctl disable --now wgtools-expiry.service 2>/dev/null || true
systemctl disable --now wgtools-telegram.service 2>/dev/null || true
systemctl disable --now wgtools.service 2>/dev/null || true

for service in /etc/systemd/system/wgtools-relay-home-*.service; do
  [ -e "$service" ] || continue
  systemctl disable --now "$(basename "$service")" 2>/dev/null || true
  rm -f "$service"
done

for conf in /etc/wireguard/*.conf; do
  [ -e "$conf" ] || continue
  iface="$(basename "$conf" .conf)"
  systemctl disable --now "wg-quick@${iface}.service" 2>/dev/null || true
  wg-quick down "$iface" 2>/dev/null || true
done

for unit in $(systemctl list-unit-files --no-legend 'wg-quick@*.service' 2>/dev/null | awk '{print $1}'); do
  systemctl disable --now "$unit" 2>/dev/null || true
done

if command -v wg >/dev/null 2>&1; then
  for iface in $(wg show interfaces 2>/dev/null || true); do
    ip link delete "$iface" 2>/dev/null || true
  done
fi

rm -f /etc/systemd/system/wgtools.service \
      /etc/systemd/system/wgtools-telegram.service \
      /etc/systemd/system/wgtools-expiry.service \
      /etc/systemd/system/wgtools-expiry.timer \
      /etc/sudoers.d/wgtools \
      /usr/local/libexec/wgtools-helper
rm -rf /opt/wgtools /etc/wgtools /var/lib/wgtools
rm -rf /etc/wireguard
rm -f /etc/sysctl.d/99-wgtools-wireguard.conf

apt-get purge -y wireguard wireguard-tools || true
apt-get autoremove -y --purge || true
systemctl daemon-reload
systemctl reset-failed
sysctl --system >/dev/null 2>&1 || true
EOF
```

</details>

<details>
<summary><strong>3. Полная очистка выделенного VPS Relay</strong></summary>

> **Разрушительная операция для всех экземпляров WGTools, использующих этот VPS.** Команда удаляет Relay Agent, все сохранённые tenant/transport, Relay state, все WireGuard-интерфейсы/конфиги на выделенном VPS и пакеты WireGuard.

```bash
sudo bash <<'EOF'
set -e

for service in /etc/systemd/system/wgtools-relay-transport-*.service; do
  [ -e "$service" ] || continue
  systemctl disable --now "$(basename "$service")" 2>/dev/null || true
  rm -f "$service"
done

systemctl disable --now wgtools-relay-agent.service 2>/dev/null || true
rm -f /etc/systemd/system/wgtools-relay-agent.service

if command -v wg >/dev/null 2>&1; then
  for iface in $(wg show interfaces 2>/dev/null || true); do
    ip link delete "$iface" 2>/dev/null || true
  done
fi

rm -rf /opt/wgtools-relay /var/lib/wgtools-relay
rm -rf /etc/wireguard
apt-get purge -y wireguard wireguard-tools || true
apt-get autoremove -y --purge || true
systemctl daemon-reload
systemctl reset-failed
EOF
```

</details>

## Безопасность

WGTools — привилегированное приложение администрирования. Перед публикацией веб-панели за пределами доверенной сети прочитайте [SECURITY.md](SECURITY.md).

При сообщении об уязвимости не публикуйте приватные ключи, `.wgtbackup`, пароли, bot token или production-конфигурацию в открытом issue.

## Лицензия

См. [LICENSE](LICENSE).
