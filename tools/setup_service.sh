#!/bin/bash
# 耗材屋后端 systemd 服务配置脚本
# 用法: ./setup_service.sh install [运行用户] [yao可执行文件路径]
# 注意: 普通用户执行，需要 sudo 的命令会自动请求密码

set -e

# 配置
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HCW_YAO_DIR="$(dirname "$SCRIPT_DIR")"
SERVICE_NAME="hcw_yao"

# 检测 systemctl 命令路径
detect_systemctl() {
    command -v systemctl 2>/dev/null || echo ""
}

SYSTEMCTL_BIN=$(detect_systemctl)

# 检测 systemd 服务目录
detect_systemd_dir() {
    if [ -d "/etc/systemd/system" ]; then
        echo "/etc/systemd/system"
    elif [ -d "/lib/systemd/system" ]; then
        echo "/lib/systemd/system"
    elif [ -d "/usr/lib/systemd/system" ]; then
        echo "/usr/lib/systemd/system"
    else
        echo ""
    fi
}

SYSTEMD_DIR=$(detect_systemd_dir)
SERVICE_FILE="${SYSTEMD_DIR}/${SERVICE_NAME}.service"

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# 获取运行用户（优先使用参数，其次当前用户）
get_run_user() {
    local specified_user="$1"
    if [ -n "$specified_user" ]; then
        echo "$specified_user"
    else
        echo "$(whoami)"
    fi
}

# 获取 yao 可执行文件路径
get_yao_bin() {
    local specified_path="$1"
    if [ -n "$specified_path" ]; then
        # 用户指定了路径，转换为绝对路径
        if [[ "$specified_path" = /* ]]; then
            echo "$specified_path"
        else
            echo "$(cd "$(dirname "$specified_path")" && pwd)/$(basename "$specified_path")"
        fi
    else
        # 默认路径
        echo "${HCW_YAO_DIR}/yao"
    fi
}

# 安装服务
install_service() {
    local user=$(get_run_user "$1")
    local yao_bin=$(get_yao_bin "$2")

    # 检查 systemctl 是否可用
    if [ -z "$SYSTEMCTL_BIN" ]; then
        log_error "未检测到 systemctl 命令，无法安装服务"
        exit 1
    fi
    log_info "systemctl 路径: ${SYSTEMCTL_BIN}"

    # 检查 systemd 目录是否可用
    if [ -z "$SYSTEMD_DIR" ]; then
        log_error "未检测到 systemd 服务目录，无法安装服务"
        exit 1
    fi
    log_info "systemd 目录: ${SYSTEMD_DIR}"

    log_info "服务运行用户: ${user}"
    log_info "Yao 可执行文件: ${yao_bin}"

    log_info "检查 yao 二进制文件..."
    if [ ! -f "$yao_bin" ]; then
        log_error "yao 二进制文件不存在: ${yao_bin}"
        log_error "请使用第三个参数指定正确的路径，例如: $0 install ${user} /path/to/yao"
        exit 1
    fi

    # 确保yao可执行
    sudo chmod +x "$yao_bin"

    log_info "创建 systemd 服务文件..."

    # 创建服务文件内容（需要sudo写入/etc/systemd/system）
    sudo tee "$SERVICE_FILE" > /dev/null <<EOF
[Unit]
Description=HCW Yao Backend Service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${user}
WorkingDirectory=${HCW_YAO_DIR}
ExecStartPre=/bin/sleep 10
ExecStart=${yao_bin} start
Restart=on-failure
RestartSec=5
StandardOutput=journal
StandardError=journal

# 环境变量
Environment=YAO_ENV=production

[Install]
WantedBy=multi-user.target
EOF

    log_info "重新加载 systemd 配置..."
    sudo "$SYSTEMCTL_BIN" daemon-reload

    log_info "启用服务开机自启..."
    sudo "$SYSTEMCTL_BIN" enable "$SERVICE_NAME"

    log_info "启动服务..."
    sudo "$SYSTEMCTL_BIN" start "$SERVICE_NAME"

    sleep 2

    # 检查状态
    if "$SYSTEMCTL_BIN" is-active --quiet "$SERVICE_NAME"; then
        log_info "服务安装成功并已启动!"
        echo ""
        show_status
    else
        log_error "服务启动失败"
        "$SYSTEMCTL_BIN" status "$SERVICE_NAME" --no-pager || true
    fi
}

# 卸载服务
uninstall_service() {
    log_info "停止服务..."
    sudo "$SYSTEMCTL_BIN" stop "$SERVICE_NAME" 2>/dev/null || true

    log_info "禁用服务..."
    sudo "$SYSTEMCTL_BIN" disable "$SERVICE_NAME" 2>/dev/null || true

    log_info "删除服务文件..."
    sudo rm -f "$SERVICE_FILE"

    log_info "重新加载 systemd 配置..."
    sudo "$SYSTEMCTL_BIN" daemon-reload

    log_info "服务已卸载"
}

# 显示状态
show_status() {
    log_info "服务状态:"
    echo ""
    "$SYSTEMCTL_BIN" status "$SERVICE_NAME" --no-pager || true
}

# 重启服务
restart_service() {
    log_info "重启服务..."
    sudo "$SYSTEMCTL_BIN" restart "$SERVICE_NAME"
    sleep 2
    show_status
}

# 查看日志
show_logs() {
    local lines="${1:-50}"
    log_info "最近 ${lines} 条日志:"
    journalctl -u "$SERVICE_NAME" -n "$lines" --no-pager
}

# 显示帮助
show_help() {
    echo "耗材屋后端 systemd 服务配置脚本"
    echo ""
    echo "用法:"
    echo "  $0 install [用户] [yao路径]  安装服务"
    echo "  $0 uninstall                 卸载服务"
    echo "  $0 restart                   重启服务"
    echo "  $0 start                     启动服务"
    echo "  $0 stop                      停止服务"
    echo "  $0 status                    查看服务状态"
    echo "  $0 logs [N]                  查看最近N条日志（默认50）"
    echo "  $0 help                      显示帮助"
    echo ""
    echo "示例:"
    echo "  $0 install                   # 服务以当前用户身份运行，使用默认yao路径"
    echo "  $0 install lvuser            # 服务以lvuser身份运行"
    echo "  $0 install lvuser /opt/yao   # 指定用户和yao可执行文件路径"
    echo ""
    echo "配置信息:"
    echo "  服务名称:    ${SERVICE_NAME}"
    echo "  工作目录:    ${HCW_YAO_DIR}"
    echo "  默认Yao路径: ${HCW_YAO_DIR}/yao"
    echo "  systemctl:   ${SYSTEMCTL_BIN:-未检测到}"
    echo "  systemd目录: ${SYSTEMD_DIR:-未检测到}"
    echo ""
    echo "注意: 需要 sudo 的命令会自动请求密码"
}

# 主逻辑
main() {
    case "${1:-}" in
        install)
            install_service "$2" "$3"
            ;;
        uninstall)
            uninstall_service
            ;;
        status)
            show_status
            ;;
        restart)
            restart_service
            ;;
        start)
            log_info "启动服务..."
            sudo "$SYSTEMCTL_BIN" start "$SERVICE_NAME"
            show_status
            ;;
        stop)
            log_info "停止服务..."
            sudo "$SYSTEMCTL_BIN" stop "$SERVICE_NAME"
            show_status
            ;;
        logs)
            show_logs "$2"
            ;;
        help|--help|-h)
            show_help
            ;;
        *)
            show_help
            exit 1
            ;;
    esac
}

main "$@"
