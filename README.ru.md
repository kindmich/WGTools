# WGTools

WGTools — открытая браузерная панель управления сервером WireGuard на Debian.

В репозитории опубликован **полный исходный код** приложения: Python/FastAPI, HTML, JavaScript, CSS, systemd units, установочные скрипты и привилегированный helper. Это позволяет до установки проверить, какие команды выполняет программа и какие данные она хранит.

> **Важно:** WGTools работает от `root`, потому что управляет WireGuard, маршрутами и firewall. Встроенный веб-сервер по умолчанию использует HTTP. Размещайте панель только в доверенной LAN/VPN либо за HTTPS reverse proxy. Не публикуйте порт `8341` напрямую в Интернет.

[English README](README.md)

## Быстрая установка

```bash
curl -fsSL https://raw.githubusercontent.com/KindMich/WGTools/main/install.sh | sudo bash
```

В конце установщик покажет локальный адрес, например:

```text
WGTools v0.13.2 is installed.
Open: http://192.168.50.10:8341
```

Откройте адрес в браузере и создайте первого пользователя WGTools.

WireGuard на чистой машине не ставится «тихо» вместе с панелью. Если его нет, перейдите **Сервер → Установить WireGuard**, а затем создайте сервер через мастер.

## Если хотите сначала проверить исходники

```bash
git clone https://github.com/KindMich/WGTools.git
cd WGTools
```

Можно изучить весь проект, а особенно:

```bash
less install.sh
less scripts/install.sh
less scripts/wgtools-helper
cat systemd/wgtools.service
cat systemd/wgtools-telegram.service
```

После проверки:

```bash
sudo ./scripts/install.sh
```

Для конкретного релиза:

```bash
git checkout v0.13.2
sudo ./scripts/install.sh
```

## Основные возможности

- состояние WireGuard, peers, handshakes и трафик;
- CPU/RAM/сеть сервера;
- Start / Restart / Stop интерфейса WireGuard;
- установка WireGuard и первичная настройка на чистой Debian;
- визуальное управление адресами, портом, NAT, forwarding, policy routing и маршрутами;
- обычные и Site-to-site клиенты;
- QR и готовый `.conf` для клиентов, созданных WGTools;
- Full Tunnel и Full Tunnel except local networks;
- firewall-правила с несколькими сетями назначения;
- пользователи WGTools и авторизация;
- raw-редактор `wg0.conf` для опытных пользователей;
- автоматические резервные копии и rollback;
- полная переносимая `.wgtbackup` копия для миграции;
- встроенный Telegram Bot;
- русский и английский интерфейс;
- встроенная справка.

## Приватность

WGTools не содержит аналитики или телеметрии приложения и не отправляет конфигурацию WireGuard, ключи, peers, логины или статистику разработчику.

Внешние соединения возникают только для явно используемых функций:

- Telegram Bot → `api.telegram.org`, если интеграция настроена и включена;
- `apt` → настроенные Debian-репозитории во время установки пакетов;
- bootstrap installer → GitHub для скачивания открытого исходного кода WGTools.

Подробности: [PRIVACY.md](PRIVACY.md) и [SECURITY.md](SECURITY.md).

## Полная резервная копия

Файл `.wgtbackup` может содержать приватные ключи WireGuard, приватные ключи клиентов, хэши паролей WGTools и Telegram Bot Token. Храните его как пароль/SSH private key и никогда не прикладывайте к публичным GitHub Issues.

## Удаление

```bash
sudo /opt/wgtools/scripts/uninstall.sh
```

Каталог `/var/lib/wgtools` намеренно сохраняется, чтобы случайно не уничтожить базу и резервные копии.

## Примеры в документации

Все сети и имена в документации вымышлены, например:

```text
VPN:              10.77.0.0/24
Сервер:           10.77.0.1/24
LAN:              192.168.50.0/24
Gateway:          192.168.50.1
Site-to-site LAN: 192.168.60.0/24
Endpoint:         vpn.example.com
```

## Лицензия

MIT — см. [LICENSE](LICENSE).
