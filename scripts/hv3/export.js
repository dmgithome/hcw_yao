/**
 * 通用表导出为 Excel 的工具方法
 *
 * 约定：
 * - 使用 yao.table.Search 预估总行数，超过 maxRows 时直接报错，避免一次性导出过多数据
 * - 使用 yao.table.Export 生成 Excel 文件（存储在系统配置的目录下）
 * - 再通过 flows.fs.attachment 统一输出二进制内容和文件名
 *
 * 注意：这里假定导出的文件挂在 public 文件系统下，如果项目有特殊约定，可以按需调整 type。
 */

/**
 * 导出指定表为 Excel
 * @param {string} tableId Yao 表 ID，例如 "hv3.stock.inventory"
 * @param {object} query  yao.table.Search/Export 的查询条件（wheres/withs/orders 等）
 * @param {string} filenamePrefix 导出的文件名前缀，例如 "库存查询"
 * @param {number} [maxRows=50000] 最大允许导出的行数
 * @param {number} [batchSize=2000] Export 内部分页时单次查询的页面大小
 */
function exportTableExcel(tableId, query, filenamePrefix, maxRows, batchSize) {
  maxRows = maxRows || 50000;
  batchSize = batchSize || 2000;

  // 1. 预估总行数
  const searchRes =
    Process('yao.table.Search', tableId, query || {}, 1, 1) || {};
  const total = Number(searchRes.total || 0);

  if (!total || total <= 0) {
    return Process(
      'scripts.return.Error',
      null,
      400,
      '没有可导出的数据'
    );
  }

  if (total > maxRows) {
    return Process(
      'scripts.return.Error',
      null,
      400,
      `导出数量 ${total} 超过限制 ${maxRows} 条，请缩小筛选范围后再试`
    );
  }

  // 2. 生成文件名
  const now = new Date();
  const pad = (n) => (n < 10 ? '0' + n : '' + n);
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  const HH = pad(now.getHours());
  const MM = pad(now.getMinutes());
  const SS = pad(now.getSeconds());
  const safePrefix = (filenamePrefix || 'export').replace(/[\\s]/g, '');
  const filename = `${safePrefix}_${yyyy}${mm}${dd}_${HH}${MM}${SS}.xlsx`;

  // 3. 调用标准导出
  // 返回值为相对路径，例如 "/20231115/xxx.xlsx"
  const relativePath = Process(
    'yao.table.Export',
    tableId,
    query || {},
    batchSize
  );

  // 4. 通过统一的附件下载 flow 输出
  // 这里约定使用 public 文件系统，如有需要可切换为 project 等
  const fileResult = Process('flows.fs.attachment', 'public', relativePath);

  // flows.fs.attachment 默认会返回 {content, type, filename}
  // 为了让前端文件名更友好，这里强制替换为我们生成的 filename
  fileResult.filename = filename;

  return fileResult;
}

// 导出给其它脚本使用
module.exports = {
  exportTableExcel
};

