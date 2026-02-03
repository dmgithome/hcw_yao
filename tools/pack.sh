#!/bin/bash
# 耗材屋后端增量打包脚本
# 用法: ./pack.sh <基准版本> [输出文件名]
# 示例: ./pack.sh v1.0.0
#       ./pack.sh HEAD~5
#       ./pack.sh abc1234

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HCW_YAO_DIR="$(dirname "$SCRIPT_DIR")"
OUTPUT_DIR="${HCW_YAO_DIR}/.."
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

show_help() {
    echo "耗材屋后端增量打包脚本"
    echo ""
    echo "用法:"
    echo "  $0 <基准版本> [输出文件名]    打包基准版本之后的变动"
    echo "  $0 --list                     列出可用的版本标签"
    echo "  $0 --help                     显示帮助"
    echo ""
    echo "基准版本可以是:"
    echo "  - 标签名: v1.0.0, v1.1.0"
    echo "  - 提交哈希: abc1234"
    echo "  - 相对引用: HEAD~5, HEAD^"
    echo ""
    echo "示例:"
    echo "  $0 v1.0.0                     打包v1.0.0之后的所有变动"
    echo "  $0 HEAD~3 hotfix.tar.gz       打包最近3次提交的变动"
}

list_tags() {
    cd "$HCW_YAO_DIR"
    log_info "可用的版本标签:"
    git tag -l --sort=-v:refname | head -20
    echo ""
    log_info "最近20次提交:"
    git log --oneline -20
}

cd "$HCW_YAO_DIR"

# 检查是否是git仓库
if [ ! -d ".git" ]; then
    log_error "当前目录不是git仓库"
    exit 1
fi

# 参数处理
case "${1:-}" in
    --list)
        list_tags
        exit 0
        ;;
    --help|-h|"")
        show_help
        exit 0
        ;;
esac

BASE_REF="$1"
OUTPUT_NAME="${2:-hcw_yao_update_${TIMESTAMP}.tar.gz}"
OUTPUT_PATH="${OUTPUT_DIR}/${OUTPUT_NAME}"

# 验证基准版本是否有效
if ! git rev-parse "$BASE_REF" >/dev/null 2>&1; then
    log_error "无效的基准版本: ${BASE_REF}"
    echo "使用 $0 --list 查看可用版本"
    exit 1
fi

# 获取变动文件列表（排除已删除的文件）
log_info "获取 ${BASE_REF}..HEAD 的变动文件..."
CHANGED_FILES=$(git diff --name-only --diff-filter=ACMR "$BASE_REF"..HEAD)

if [ -z "$CHANGED_FILES" ]; then
    log_warn "没有变动的文件"
    exit 0
fi

# 过滤掉不需要的文件
PACK_FILES=""
while IFS= read -r file; do
    # 跳过不需要打包的文件
    case "$file" in
        .git/*|*.log|logs/*|.env|.env.*|db/*.db|.DS_Store)
            continue
            ;;
    esac
    # 确保文件存在
    if [ -f "$file" ]; then
        PACK_FILES="$PACK_FILES $file"
    fi
done <<< "$CHANGED_FILES"

if [ -z "$PACK_FILES" ]; then
    log_warn "过滤后没有需要打包的文件"
    exit 0
fi

# 显示将要打包的文件
log_info "将打包以下文件:"
echo "$PACK_FILES" | tr ' ' '\n' | grep -v '^$' | sed 's/^/  /'

# 转换shell脚本换行符为LF
log_info "转换脚本换行符..."
for file in $PACK_FILES; do
    if [[ "$file" == *.sh ]]; then
        if command -v dos2unix &> /dev/null; then
            dos2unix -q "$file" 2>/dev/null || true
        elif command -v sed &> /dev/null; then
            sed -i 's/\r$//' "$file" 2>/dev/null || true
        fi
    fi
done

# 打包
log_info "打包到: ${OUTPUT_PATH}"
tar -czf "$OUTPUT_PATH" $PACK_FILES

log_info "打包完成!"
ls -lh "$OUTPUT_PATH"
echo ""
log_info "文件数量: $(echo $PACK_FILES | wc -w | tr -d ' ')"
log_info "基准版本: ${BASE_REF}"
log_info "当前版本: $(git rev-parse --short HEAD)"
