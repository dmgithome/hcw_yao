#!/bin/bash
# 耗材屋后端更新脚本
# 用法: ./update.sh <更新包路径.tar.gz>
# 注意: 普通用户执行，systemctl 命令会自动请求 sudo

set -e

# 配置
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HCW_YAO_DIR="$(dirname "$SCRIPT_DIR")"
BACKUP_DIR="${HCW_YAO_DIR}/../hcw_yao_backups"
SERVICE_NAME="hcw_yao"

# 检测 systemctl 命令路径
detect_systemctl() {
    command -v systemctl 2>/dev/null || echo ""
}

SYSTEMCTL_BIN=$(detect_systemctl)

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# 停止服务（需要sudo）
stop_service() {
    if [ -z "$SYSTEMCTL_BIN" ]; then
        log_warn "未检测到 systemctl，跳过服务管理"
        return 0
    fi
    log_info "停止服务 ${SERVICE_NAME}..."
    if "$SYSTEMCTL_BIN" is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
        sudo "$SYSTEMCTL_BIN" stop "$SERVICE_NAME"
        sleep 2
        log_info "服务已停止"
    else
        log_warn "服务未运行或不存在"
    fi
}

# 启动服务（需要sudo）
start_service() {
    if [ -z "$SYSTEMCTL_BIN" ]; then
        log_warn "未检测到 systemctl，跳过服务管理"
        return 0
    fi
    log_info "启动服务 ${SERVICE_NAME}..."
    if "$SYSTEMCTL_BIN" list-unit-files | grep -q "$SERVICE_NAME"; then
        sudo "$SYSTEMCTL_BIN" start "$SERVICE_NAME"
        sleep 2
        if "$SYSTEMCTL_BIN" is-active --quiet "$SERVICE_NAME"; then
            log_info "服务已启动"
        else
            log_error "服务启动失败"
            "$SYSTEMCTL_BIN" status "$SERVICE_NAME" --no-pager || true
        fi
    else
        log_warn "服务未配置，跳过启动"
    fi
}

# 创建增量备份（只备份即将被更新的文件 + 数据库）
create_incremental_backup() {
    local src_dir="$1"  # 更新包解压后的目录
    local timestamp=$(date +%Y%m%d_%H%M%S)
    local backup_path="${BACKUP_DIR}/backup_${timestamp}"
    local parent_dir="$(dirname "$HCW_YAO_DIR")"

    # 确保父目录和工作目录权限正确
    sudo chown "$(whoami):$(id -gn)" "$parent_dir"
    sudo chown "$(whoami):$(id -gn)" "$HCW_YAO_DIR"

    # 创建备份目录
    if [ ! -d "$BACKUP_DIR" ]; then
        log_info "创建备份目录 ${BACKUP_DIR}..."
        mkdir -p "$BACKUP_DIR"
    fi
    mkdir -p "$backup_path"

    log_info "创建增量备份到 ${backup_path}..."

    # 1. 备份数据库（整个 db 目录）
    if [ -d "$HCW_YAO_DIR/db" ]; then
        log_info "备份数据库..."
        sudo cp -a "$HCW_YAO_DIR/db" "$backup_path/"
    fi

    # 2. 只备份更新包中涉及的文件（旧版本）
    log_info "备份即将被更新的文件..."
    cd "$src_dir"
    find . -type f | while read -r file; do
        local target_file="$HCW_YAO_DIR/$file"
        if [ -f "$target_file" ]; then
            local backup_file="$backup_path/$file"
            mkdir -p "$(dirname "$backup_file")"
            sudo cp -a "$target_file" "$backup_file"
        fi
    done

    sudo chown -R "$(whoami):$(id -gn)" "$backup_path"

    # 记录备份信息
    echo "$timestamp" > "${BACKUP_DIR}/latest"
    log_info "增量备份完成: ${backup_path}"
    echo "$backup_path"
}

# 还原备份
restore_backup() {
    local backup_name="$1"
    local backup_path
    local parent_dir="$(dirname "$HCW_YAO_DIR")"

    if [ -z "$backup_name" ]; then
        # 使用最新备份
        if [ -f "${BACKUP_DIR}/latest" ]; then
            local latest=$(cat "${BACKUP_DIR}/latest")
            backup_path="${BACKUP_DIR}/backup_${latest}"
        else
            log_error "没有找到备份记录"
            exit 1
        fi
    else
        backup_path="${BACKUP_DIR}/${backup_name}"
    fi

    if [ ! -d "$backup_path" ]; then
        log_error "备份目录不存在: ${backup_path}"
        exit 1
    fi

    log_info "从 ${backup_path} 还原..."

    # 确保权限正确
    sudo chown "$(whoami):$(id -gn)" "$parent_dir"
    sudo chown "$(whoami):$(id -gn)" "$HCW_YAO_DIR"

    stop_service

    # 增量还原：只覆盖备份中存在的文件（不删除其他文件）
    log_info "还原文件..."
    if command -v rsync &> /dev/null; then
        sudo rsync -av "$backup_path/" "$HCW_YAO_DIR/"
    else
        sudo cp -a "$backup_path"/* "$HCW_YAO_DIR/"
    fi

    # 确保当前用户有权限
    sudo chown -R "$(whoami):$(id -gn)" "$HCW_YAO_DIR"

    log_info "还原完成"
    start_service
}

# 列出备份
list_backups() {
    log_info "可用备份列表:"
    if [ -d "$BACKUP_DIR" ]; then
        ls -lt "$BACKUP_DIR" | grep "^d" | awk '{print $NF}' | head -10
        if [ -f "${BACKUP_DIR}/latest" ]; then
            echo -e "\n最新备份: backup_$(cat ${BACKUP_DIR}/latest)"
        fi
    else
        log_warn "没有备份"
    fi
}

# 执行更新
do_update() {
    local update_pkg="$1"

    if [ ! -f "$update_pkg" ]; then
        log_error "更新包不存在: ${update_pkg}"
        exit 1
    fi

    local pkg_name=$(basename "$update_pkg")
    local temp_dir=$(mktemp -d)

    log_info "解压更新包: ${pkg_name}"

    # 解压到临时目录
    if [[ "$pkg_name" == *.tar.gz ]] || [[ "$pkg_name" == *.tgz ]]; then
        tar -xzf "$update_pkg" -C "$temp_dir"
    elif [[ "$pkg_name" == *.zip ]]; then
        unzip -q "$update_pkg" -d "$temp_dir"
    else
        log_error "不支持的压缩格式，仅支持 .tar.gz .tgz .zip"
        rm -rf "$temp_dir"
        exit 1
    fi

    # 查找解压后的根目录
    local src_dir="$temp_dir"
    local dir_count=$(find "$temp_dir" -maxdepth 1 -type d | wc -l)
    if [ "$dir_count" -eq 2 ]; then
        src_dir=$(find "$temp_dir" -maxdepth 1 -type d ! -path "$temp_dir" | head -1)
    fi

    # 停止服务
    stop_service

    # 创建增量备份（只备份即将被覆盖的文件 + 数据库）
    create_incremental_backup "$src_dir"

    # 复制更新文件
    log_info "应用更新..."

    # 覆盖更新（使用 sudo 处理 root 拥有的目录）
    if command -v rsync &> /dev/null; then
        sudo rsync -av --exclude='.git' --exclude='node_modules' --exclude='db' \
              --exclude='.env' --exclude='.env.*' \
              "$src_dir/" "$HCW_YAO_DIR/"
    else
        sudo cp -r "$src_dir"/* "$HCW_YAO_DIR/"
    fi

    # 确保当前用户有权限
    sudo chown -R "$(whoami):$(id -gn)" "$HCW_YAO_DIR"

    # 清理临时目录
    rm -rf "$temp_dir"

    log_info "更新完成"

    # 启动服务
    start_service
}

# 显示帮助
show_help() {
    echo "耗材屋后端更新脚本"
    echo ""
    echo "用法:"
    echo "  $0 <更新包路径>        执行更新"
    echo "  $0 --restore [备份名]  还原备份（默认最新）"
    echo "  $0 --list              列出可用备份"
    echo "  $0 --help              显示帮助"
    echo ""
    echo "示例:"
    echo "  $0 ../update_20231226.tar.gz"
    echo "  $0 --restore"
    echo "  $0 --restore backup_20231226_120000"
    echo ""
    echo "注意: 普通用户执行，systemctl 命令会自动请求 sudo 密码"
}

# 主逻辑
main() {
    case "${1:-}" in
        --restore)
            restore_backup "$2"
            ;;
        --list)
            list_backups
            ;;
        --help|-h)
            show_help
            ;;
        "")
            show_help
            exit 1
            ;;
        *)
            do_update "$1"
            ;;
    esac
}

main "$@"
