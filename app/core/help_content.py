from __future__ import annotations


def _section(section_id: str, title: str, intro: str, topics: list[dict]) -> dict:
    return {"id": section_id, "title": title, "intro": intro, "topics": topics}


def _topic(title: str, paragraphs: list[str] | None = None, bullets: list[str] | None = None, example_title: str = "", example_lines: list[str] | None = None, warning: str = "") -> dict:
    return {
        "title": title,
        "paragraphs": paragraphs or [],
        "bullets": bullets or [],
        "example_title": example_title,
        "example_lines": example_lines or [],
        "warning": warning,
    }


HELP = {
    "ru": [
        _section(
            "dashboard",
            "Главная",
            "Главная страница показывает текущее состояние WireGuard и самой Debian-машины. Здесь удобно быстро понять, работает ли VPN, кто подключён и есть ли нагрузка на сервер.",
            [
                _topic(
                    "Состояние WireGuard и управление",
                    bullets=[
                        "Пуск запускает wg-quick для текущего интерфейса, если он остановлен.",
                        "Перезапуск кратковременно отключает активных клиентов; они переподключаются автоматически.",
                        "Стоп останавливает WireGuard и разрывает все активные VPN-сессии.",
                        "Кнопки недоступны, когда действие не имеет смысла: например, Пуск отключён у уже работающего интерфейса.",
                    ],
                    example_title="Пример",
                    example_lines=["Интерфейс: wg0", "VPN-адрес сервера: 10.77.0.1/24", "Порт: 51820"],
                ),
                _topic(
                    "CPU, память и сеть",
                    paragraphs=["Карточки ресурсов относятся ко всей Debian-машине, а не только к WireGuard."],
                    bullets=[
                        "CPU — текущая загрузка процессора и Load Average.",
                        "Память — занятая и общая оперативная память.",
                        "Сеть — текущая скорость RX/TX внешнего интерфейса.",
                        "CPU, память и сеть сохраняют скользящий суточный график с шагом около одной минуты.",
                        "Uptime — время работы операционной системы с последней загрузки.",
                    ],
                ),
                _topic(
                    "Клиенты online/offline",
                    paragraphs=["WGTools считает peer онлайн, если его последний handshake свежее порога Online из Настроек."],
                    bullets=[
                        "У подключённого peer под именем показывается его текущий Endpoint — внешний IP и порт, с которого он пришёл.",
                        "VPN-адрес peer остаётся отдельным столбцом.",
                        "Never/Никогда означает, что сервер ещё не видел успешного handshake этого peer.",
                    ],
                    example_title="Пример",
                    example_lines=["Peer: 6", "VPN: 10.77.0.10/32", "Endpoint: 203.0.113.25:63275"],
                ),
                _topic(
                    "Трафик",
                    bullets=[
                        "RX/TX в блоке WireGuard — накопленный трафик peer с момента запуска интерфейса.",
                        "RX/TX в карточке сети — текущая скорость сетевого интерфейса в секунду.",
                        "Эти показатели дополняют друг друга и не должны совпадать.",
                    ],
                ),
            ],
        ),
        _section(
            "server",
            "Сервер",
            "Здесь находится основная конфигурация WireGuard, маршрутизация, NAT и firewall. Простые настройки редактируются формами, а сложные всегда можно изменить через raw-редактор wg0.conf.",
            [
                _topic(
                    "Чистая Debian: установка и создание сервера",
                    paragraphs=["Если WireGuard не установлен, WGTools предложит установить пакет. После установки появится мастер создания первого интерфейса."],
                    bullets=[
                        "Выберите VPN-пул, адрес сервера, порт, внешний интерфейс и локальную сеть.",
                        "При необходимости включите отдельную таблицу policy routing.",
                        "WGTools создаст ключи, wg0.conf, forwarding/NAT и включит wg-quick@wg0.",
                    ],
                    example_title="Базовый пример",
                    example_lines=["VPN-пул: 10.77.0.0/24", "Сервер: 10.77.0.1/24", "ListenPort: 51820"],
                ),
                _topic(
                    "Основные настройки сервера",
                    bullets=[
                        "VPN-пул определяет, из какой сети выдаются адреса новым клиентам.",
                        "VPN-адрес сервера обычно является первым доступным адресом этой сети.",
                        "ListenPort — UDP-порт WireGuard.",
                        "Внешний интерфейс — интерфейс Debian, через который сервер выходит в локальную сеть/интернет.",
                        "Локальная сеть используется для маршрутов и правил доступа.",
                    ],
                    warning="Смена VPN-пула блокируется, если существующие peer-адреса перестанут в него входить.",
                ),
                _topic(
                    "Policy routing",
                    paragraphs=["Отдельная таблица маршрутизации нужна, когда трафик клиентов WireGuard должен обрабатываться по особым правилам, независимо от основной таблицы Linux."],
                    example_title="Пример текущей схемы",
                    example_lines=[
                        "Источник: 10.77.0.0/24",
                        "Таблица: 200",
                        "Default via: 192.168.50.1 dev eth0",
                        "Локальная сеть: 192.168.50.0/24 dev eth0",
                    ],
                ),
                _topic(
                    "Site-to-site маршруты",
                    paragraphs=["Сети, указанные у peer типа Site-to-site как Remote Networks, принадлежат этому peer и управляются автоматически."],
                    bullets=[
                        "Такие строки защищены от удаления в таблице маршрутов.",
                        "Чтобы изменить сеть, откройте соответствующий peer во вкладке Клиенты.",
                        "При policy routing WGTools может создать маршрут и в отдельной таблице, и в main.",
                    ],
                    example_title="Примеры",
                    example_lines=["10.77.0.20/32 → сеть 192.168.60.0/24", "10.77.0.21/32 → сеть 192.168.70.0/24"],
                ),
                _topic(
                    "Пользовательские маршруты",
                    paragraphs=["Кнопка Добавить маршрут предназначена для маршрутов, которые не являются частью базовой настройки сервера или Site-to-site peer."],
                    bullets=[
                        "Можно указать сеть, gateway, интерфейс и таблицу main/номер таблицы.",
                        "Пользовательские маршруты можно изменять и удалять прямо из таблицы.",
                        "Для системных и Site-to-site маршрутов WGTools показывает, где ими нужно управлять.",
                    ],
                ),
                _topic(
                    "Firewall и NAT",
                    bullets=[
                        "Базовые ACCEPT и MASQUERADE управляются переключателями в настройках сервера.",
                        "Правила доступа можно добавлять отдельно: Source, Destination, ACCEPT/REJECT/DROP, TCP/UDP и порт.",
                        "Поддерживаются одиночные IP, CIDR-сети и диапазоны IP.",
                        "В поле Назначение можно указать несколько сетей через запятую — WGTools создаст отдельное правило для каждой сети.",
                        "Сложные iptables-правила, которые нельзя безопасно выразить простой формой, оставляются для raw-редактора.",
                    ],
                    example_title="Пример ограничения доступа",
                    example_lines=["Source: 10.77.0.100-10.77.0.120", "Destination: 192.168.50.0/24", "Action: REJECT"],
                ),
                _topic(
                    "Безопасное применение",
                    paragraphs=["Перед изменениями серверной конфигурации WGTools делает резервную копию, проверяет новый конфиг и применяет его. Если интерфейс не запускается, выполняется rollback."],
                    warning="Изменение Address, PostUp/PostDown, firewall или маршрутизации требует кратковременного перезапуска WireGuard.",
                ),
            ],
        ),
        _section(
            "clients",
            "Клиенты",
            "Вкладка Клиенты управляет обычными устройствами и Site-to-site peer. Новые peer получают первый свободный адрес из VPN-пула.",
            [
                _topic(
                    "Обычный клиент",
                    bullets=[
                        "Укажите имя peer; VPN-адрес предложится автоматически, но его можно изменить.",
                        "Keepalive 25 секунд подходит для мобильных клиентов и устройств за NAT.",
                        "Для обычного клиента поле Remote Networks скрыто — оно ему не требуется.",
                        "Маршрут по умолчанию для нового клиента — Весь трафик через VPN (0.0.0.0/0).",
                        "Режим «Весь трафик кроме локальных сетей» использует Full Tunnel, показывает текущую локальную и Site-to-site топологию в AllowedIPs и автоматически создаёт серверные REJECT-правила для этих сетей.",
                        "В поле «Разрешённые локальные адреса» можно указать отдельные IP/CIDR, которые должны оставаться доступны внутри заблокированных локальных или Site-to-site сетей. WGTools создаёт для них управляемые ACCEPT-исключения выше общих REJECT-правил.",
                        "Режим «VPN + локальная сеть» автоматически включает VPN-пул, локальную сеть сервера и все текущие Site-to-site сети. «Свои маршруты» начинает с пустого поля.",
                        "Автоматическая политика синхронизируется при добавлении, изменении или удалении Site-to-site peer. Если удалить одно автоматически созданное REJECT-правило, эта сеть становится исключением целиком только для данного клиента, а остальные ограничения продолжают синхронизироваться автоматически.",
                        "При удалении клиента WGTools автоматически удаляет все созданные для него правила политики. Пользовательские правила, не помеченные как принадлежащие клиенту, сохраняются.",
                    ],
                    example_title="Пример",
                    example_lines=["Name: phone_demo", "VPN: 10.77.0.10/32", "AllowedIPs клиента: 0.0.0.0/0", "Keepalive: 25"],
                ),
                _topic(
                    "Endpoint клиента",
                    paragraphs=["Адрес/домен сервера и порт используются только при генерации клиентского конфига."],
                    bullets=[
                        "Адрес или домен вводится отдельно и может быть, например, vpn.example.com.",
                        "Порт автоматически берётся из ListenPort серверного wg0.conf.",
                        "Ранее введённые адреса сохраняются в истории браузера для быстрого выбора.",
                    ],
                    example_title="Пример",
                    example_lines=["Server address: vpn.example.com", "Port: 51820"],
                ),
                _topic(
                    "Site-to-site",
                    paragraphs=["Site-to-site peer нужен, когда за удалённым WireGuard-клиентом находится целая сеть."],
                    bullets=[
                        "VPN Address — адрес самого peer в туннеле.",
                        "Remote Networks — сети, доступные за этим peer.",
                        "WGTools добавляет эти сети в серверный AllowedIPs peer и создаёт связанные маршруты.",
                    ],
                    example_title="Примеры",
                    example_lines=["branch_office: 10.77.0.20/32 + 192.168.60.0/24", "lab_router: 10.77.0.21/32 + 192.168.70.0/24"],
                ),
                _topic(
                    "Конфиг и QR",
                    bullets=[
                        "Для peer, созданного через WGTools, сохраняется клиентский PrivateKey и можно повторно открыть .conf/QR.",
                        "Для импортированного существующего peer сервер знает только PublicKey, поэтому восстановить его клиентский PrivateKey невозможно.",
                        "PrivateKey клиента хранится root-only в /var/lib/wgtools/clients/.",
                    ],
                ),
                _topic(
                    "Изменение и удаление",
                    paragraphs=["Изменения peer применяются через WireGuard без полного перезапуска интерфейса, когда это возможно."],
                    bullets=[
                        "Перед удалением создаётся резервная копия конфигурации.",
                        "Удаление Site-to-site peer также убирает связанные с ним автоматически управляемые маршруты.",
                    ],
                ),
            ],
        ),
        _section(
            "settings",
            "Настройки",
            "Здесь находятся параметры WGTools, резервные копии, пользователи, Telegram-бот и профессиональный редактор wg0.conf.",
            [
                _topic(
                    "Оформление и язык",
                    bullets=[
                        "Тема: тёмная, светлая или системная.",
                        "Язык: English или Русский.",
                        "Перевод выполняется сервером до показа страницы, поэтому при переходах между вкладками не должно быть вспышки другого языка.",
                    ],
                ),
                _topic(
                    "Обновление статуса",
                    bullets=[
                        "Интервал обновления задаёт частоту обновления Dashboard/Client status.",
                        "Порог Online определяет, сколько секунд после последнего handshake peer считается подключённым.",
                    ],
                    example_title="Типичные значения",
                    example_lines=["Refresh: 5 s", "Online threshold: 180 s"],
                ),
                _topic(
                    "Резервные копии",
                    paragraphs=["WGTools использует два разных типа резервного копирования: автоматическую историю wg0.conf и полную переносимую копию для миграции."],
                    bullets=[
                        "Автоматический backup перед опасными изменениями включён постоянно и не отключается.",
                        "Количество автоматических копий можно ограничить; старые файлы удаляются сверх лимита.",
                        "Полная копия скачивается на ваш компьютер в формате .wgtbackup.",
                        "Полная копия содержит wg0.conf, пользователей и настройки WGTools, Telegram-настройки и данные/приватные ключи клиентов, созданных WGTools.",
                        "При восстановлении архив сначала проверяется, затем создаётся страховочная копия текущего состояния. Если восстановленный WireGuard не запускается, WGTools автоматически возвращает предыдущее состояние.",
                        "После успешного восстановления требуется войти под пользователем из восстановленной базы.",
                    ],
                    warning="Файл .wgtbackup содержит секреты WireGuard и Telegram. Храните его как пароль и не публикуйте. При переезде на машину с другим именем сетевого интерфейса или другой LAN после восстановления может потребоваться изменить Uplink/Gateway в настройках сервера.",
                ),
                _topic(
                    "Пользователи",
                    bullets=[
                        "При первом запуске WGTools требует создать первого пользователя.",
                        "Все пользователи имеют одинаковые права на управление сервером.",
                        "Можно добавлять пользователей, менять пароль и удалять пользователей.",
                        "Нельзя удалить текущего или последнего оставшегося пользователя.",
                    ],
                    warning="Доступ к WGTools даёт полный контроль над WireGuard, поэтому создавайте учётные записи только для доверенных людей.",
                ),
                _topic(
                    "Telegram Bot",
                    paragraphs=["Telegram-бот встроен в WGTools и работает отдельным systemd-сервисом через Bot API long polling. Webhook и входящий порт для бота не нужны."],
                    bullets=[
                        "Создайте бота у @BotFather и вставьте Bot Token.",
                        "Включите бота и сохраните настройки.",
                        "Отправьте /start. Если ваш Telegram User ID ещё не разрешён, бот покажет этот ID без доступа к серверу.",
                        "Добавьте numeric User ID в список разрешённых и снова отправьте /start.",
                        "Бот работает только в личных чатах.",
                        "Доступны: состояние сервера, список клиентов, создание/удаление клиента, Start/Restart/Stop WireGuard.",
                    ],
                    example_title="Пример настроек для новых клиентов",
                    example_lines=["Endpoint: vpn.example.com", "DNS: 1.1.1.1, 8.8.8.8", "Маршрут: Full Tunnel 0.0.0.0/0"],
                ),
                _topic(
                    "Редактор wg0.conf",
                    paragraphs=["Расширенные настройки открывают настоящий /etc/wireguard/wg0.conf с подсветкой синтаксиса."],
                    bullets=[
                        "Подходит для конфигурации, которую нельзя выразить обычными формами WGTools.",
                        "Перед сохранением выполняется проверка и backup.",
                        "После Save & Apply интерфейс перезапускается; при ошибке WGTools возвращает предыдущий конфиг.",
                    ],
                    warning="В raw-конфиге виден PrivateKey сервера. Не копируйте его в публичные логи, issue или скриншоты.",
                ),
                _topic(
                    "Файлы WGTools",
                    example_title="Основные пути",
                    example_lines=[
                        "/etc/wireguard/wg0.conf — конфигурация WireGuard",
                        "/var/lib/wgtools/wgtools.db — пользователи и настройки WGTools",
                        "/var/lib/wgtools/clients/ — сохранённые конфиги/ключи клиентов WGTools",
                        "/var/lib/wgtools/backups/ — резервные копии wg0.conf",
                    ],
                ),
            ],
        ),
    ],
    "en": [
        _section(
            "dashboard",
            "Dashboard",
            "The Dashboard shows the current WireGuard state and basic Debian host metrics. Use it for a quick health check, peer status and server control.",
            [
                _topic("WireGuard state and controls", bullets=["Start runs wg-quick for the configured interface when it is stopped.", "Restart briefly disconnects active peers; they should reconnect automatically.", "Stop shuts WireGuard down and disconnects all VPN sessions.", "Actions that do not make sense for the current state are disabled."], example_title="Example", example_lines=["Interface: wg0", "Server VPN address: 10.77.0.1/24", "Port: 51820"]),
                _topic("CPU, memory and network", paragraphs=["These cards describe the whole Debian host, not only WireGuard."], bullets=["CPU shows current usage and load average.", "Memory shows used and total RAM.", "Network shows the current RX/TX rate of the uplink interface.", "CPU, memory and network cards keep a rolling 24-hour graph sampled once per minute.", "Uptime is the operating-system uptime."]),
                _topic("Online/offline peers", paragraphs=["A peer is considered online when its latest handshake is newer than the Online threshold configured in Settings."], bullets=["An online peer shows its current Endpoint (public IP:port) below the name.", "The VPN address remains a separate column.", "Never means the server has not seen a successful handshake for that peer."], example_title="Example", example_lines=["Peer: 6", "VPN: 10.77.0.10/32", "Endpoint: 203.0.113.25:63275"]),
                _topic("Traffic", bullets=["WireGuard RX/TX values are cumulative peer counters since the interface was started.", "The network card shows the current host interface transfer rate per second.", "The two views serve different purposes and are not expected to match."]),
            ],
        ),
        _section(
            "server",
            "Server",
            "This page contains WireGuard interface settings, routing, NAT and firewall management. Common tasks use safe forms; advanced configurations remain available through the raw wg0.conf editor.",
            [
                _topic("Clean Debian: install and create a server", paragraphs=["When WireGuard is not installed, WGTools offers to install it. After installation, the first-server wizard becomes available."], bullets=["Choose the VPN network, server address, listen port, uplink interface and local network.", "Enable a separate policy-routing table when required.", "WGTools creates keys, wg0.conf, forwarding/NAT and enables wg-quick@wg0."], example_title="Basic example", example_lines=["VPN pool: 10.77.0.0/24", "Server: 10.77.0.1/24", "ListenPort: 51820"]),
                _topic("Core server settings", bullets=["The VPN pool defines the network used for new peer addresses.", "The server VPN address is commonly the first usable address in that network.", "ListenPort is the WireGuard UDP port.", "Uplink interface is the Debian interface used for LAN/Internet access.", "Local network is used by routing and access rules."], warning="Changing the VPN pool is blocked if existing peer addresses would fall outside the new network."),
                _topic("Policy routing", paragraphs=["A separate routing table is useful when traffic sourced from WireGuard clients needs routing rules independent of the Linux main table."], example_title="Example topology", example_lines=["Source: 10.77.0.0/24", "Table: 200", "Default via: 192.168.50.1 dev eth0", "Local network: 192.168.50.0/24 dev eth0"]),
                _topic("Site-to-site routes", paragraphs=["Networks listed as Remote Networks on a Site-to-site peer belong to that peer and are managed automatically."], bullets=["These rows are protected from deletion in the routes table.", "Edit the owning peer on the Clients page to change them.", "With policy routing enabled WGTools can maintain both a policy-table route and a main-table route."], example_title="Examples", example_lines=["10.77.0.20/32 → 192.168.60.0/24", "10.77.0.21/32 → 192.168.70.0/24"]),
                _topic("Custom routes", paragraphs=["Add Route is for routes that are not part of the base server setup or a Site-to-site peer."], bullets=["Specify network, gateway, device and main/custom table as needed.", "Custom routes can be edited and deleted directly.", "System-managed and Site-to-site routes indicate where they should be changed instead."]),
                _topic("Firewall and NAT", bullets=["Base ACCEPT and MASQUERADE rules are controlled by Server Settings.", "Access rules can define Source, Destination, ACCEPT/REJECT/DROP, TCP/UDP and destination port.", "Single IPs, CIDR networks and IP ranges are supported.", "Destination may contain multiple networks separated by commas; WGTools creates one rule per destination.", "Complex iptables rules that cannot be represented safely by the form remain editable in the raw config editor."], example_title="Access-control example", example_lines=["Source: 10.77.0.100-10.77.0.120", "Destination: 192.168.50.0/24", "Action: REJECT"]),
                _topic("Safe apply", paragraphs=["Before server-level changes WGTools creates a backup, validates the new configuration and applies it. If the interface does not start, the previous configuration is restored."], warning="Address, PostUp/PostDown, firewall and routing changes require a brief WireGuard restart."),
            ],
        ),
        _section(
            "clients",
            "Clients",
            "The Clients page manages normal devices and Site-to-site peers. New peers are offered the first free address from the configured VPN pool.",
            [
                _topic("Normal client", bullets=["Enter a peer name; the first free VPN address is suggested automatically.", "Keepalive 25 seconds is a practical default for mobile/NAT clients.", "Remote Networks is hidden for normal clients because it is not needed.", "The default client route is Full Tunnel (0.0.0.0/0).", "Full tunnel except local networks keeps full tunnel active, lists the current protected LAN/Site-to-site topology in AllowedIPs and automatically adds server-side REJECT rules for those networks.", "Allowed local addresses can contain individual IPs or CIDRs that remain reachable inside an otherwise blocked local or Site-to-site network; WGTools places managed ACCEPT exceptions before the broader REJECT policy.", "VPN + local LAN automatically includes the VPN pool, server LAN and all current Site-to-site networks. Custom routes starts with an empty field.", "That generated policy is synchronized when Site-to-site peers are added, changed or removed. Deleting one generated REJECT rule makes that whole destination an exception only for this client while the remaining restrictions continue to synchronize automatically.", "Deleting the client removes all WGTools-generated policy rules that belong to it. Unrelated custom firewall rules are preserved."], example_title="Example", example_lines=["Name: phone_demo", "VPN: 10.77.0.10/32", "Client AllowedIPs: 0.0.0.0/0", "Keepalive: 25"]),
                _topic("Client endpoint", paragraphs=["The server address/domain and port are used when generating the client configuration."], bullets=["Enter a public IP or DNS name such as vpn.example.com.", "The port is read from the server ListenPort.", "Previously entered server addresses are kept in browser history for reuse."], example_title="Example", example_lines=["Server address: vpn.example.com", "Port: 51820"]),
                _topic("Site-to-site", paragraphs=["Use Site-to-site when a whole remote network is reachable behind a WireGuard peer."], bullets=["VPN Address is the peer's tunnel address.", "Remote Networks lists networks located behind that peer.", "WGTools adds them to the server-side peer AllowedIPs and maintains the related routes."], example_title="Examples", example_lines=["branch_office: 10.77.0.20/32 + 192.168.60.0/24", "lab_router: 10.77.0.21/32 + 192.168.70.0/24"]),
                _topic("Configuration and QR", bullets=["For peers created by WGTools the client PrivateKey is stored and the .conf/QR can be opened again.", "For pre-existing imported peers the server only knows the PublicKey, so the original client PrivateKey cannot be recovered.", "Client PrivateKeys are stored root-only under /var/lib/wgtools/clients/." ]),
                _topic("Edit and delete", paragraphs=["Peer-only changes are applied without a full WireGuard restart when possible."], bullets=["A backup is created before deletion.", "Deleting a Site-to-site peer also removes routes managed for its Remote Networks."]),
            ],
        ),
        _section(
            "settings",
            "Settings",
            "Settings contains WGTools preferences, backups, users, Telegram integration and the expert wg0.conf editor.",
            [
                _topic("Appearance and language", bullets=["Theme: Dark, Light or System.", "Language: English or Russian.", "Pages are translated on the server before they are sent to the browser, avoiding a language flash during navigation."]),
                _topic("Status refresh", bullets=["Refresh interval controls how often live status is refreshed.", "Online threshold controls how long after the latest handshake a peer is considered online."], example_title="Typical values", example_lines=["Refresh: 5 s", "Online threshold: 180 s"]),
                _topic("Backups", paragraphs=["WGTools has two backup layers: automatic wg0.conf history and a portable full backup for migration."], bullets=["Automatic backups before risky changes are always enabled and retention can be configured.", "Create and download a .wgtbackup file to move WGTools to another machine.", "The full backup contains wg0.conf, WGTools users/settings, Telegram settings and WGTools-managed client metadata/private keys.", "Restore validates the archive first, creates a safety backup of the current installation and rolls back automatically if the restored WireGuard configuration cannot be applied.", "After a successful restore, sign in with an account stored in the restored database."], warning="A .wgtbackup file contains WireGuard and Telegram secrets. Store it like a password and never publish it. When moving to a host with a different uplink interface or LAN, you may need to adjust Uplink/Gateway after restore."),
                _topic("Users", bullets=["The first WGTools launch requires creating the first user.", "All users currently have equal management rights.", "Users can be added, passwords changed and users removed.", "The current user and the last remaining user cannot be deleted."], warning="A WGTools account provides full WireGuard administration. Only create accounts for trusted people."),
                _topic("Telegram Bot", paragraphs=["The Telegram bot is built into WGTools and runs as a separate systemd service using Bot API long polling. It does not require a webhook or an inbound Telegram port."], bullets=["Create a bot with @BotFather and paste the Bot Token.", "Enable the bot and save settings.", "Send /start. If your Telegram User ID is not authorized yet, the bot returns only the numeric ID.", "Add that numeric ID to Allowed Telegram User IDs and send /start again.", "The bot accepts administration commands only in private chats.", "Available actions: server status, clients, create/delete client, Start/Restart/Stop WireGuard."], example_title="Defaults for bot-created clients", example_lines=["Endpoint: vpn.example.com", "DNS: 1.1.1.1, 8.8.8.8", "Route: Full Tunnel 0.0.0.0/0"]),
                _topic("wg0.conf editor", paragraphs=["Advanced Settings opens the real /etc/wireguard/wg0.conf with syntax highlighting."], bullets=["Use it for configurations that cannot be expressed by WGTools forms.", "WGTools validates and backs up the configuration before applying it.", "Save & Apply restarts the interface and automatically restores the previous config if the new one fails."], warning="The raw configuration contains the server PrivateKey. Never paste it into public logs, issues or screenshots."),
                _topic("WGTools files", example_title="Important paths", example_lines=["/etc/wireguard/wg0.conf — WireGuard configuration", "/var/lib/wgtools/wgtools.db — WGTools users and settings", "/var/lib/wgtools/clients/ — WGTools-managed client keys/configs", "/var/lib/wgtools/backups/ — wg0.conf backups"]),
            ],
        ),
    ],
}


def get_help_sections(language: str) -> list[dict]:
    return HELP.get(language) or HELP["en"]
