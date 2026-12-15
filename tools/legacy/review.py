"""Link missing events to exclusion history, archived stock, physical scan records and the sealed SPD extract."""
from collections import Counter,defaultdict
from contextlib import closing
from pathlib import Path
import csv, json, sys, sqlite3, hashlib, os
from reconcile import sealed,digest,PINS
from test_legacy import PIN,FINAL

def key(x):
    return hashlib.sha256(str(x).encode()).hexdigest() if x else ''

def review(folder):
    if not __debug__: raise RuntimeError('assertions required')
    os.umask(0o077)
    src=folder/'legacy-repaired.sqlite'
    final=digest(src)==FINAL
    orig=folder.parent/'legacy-1558/original.sqlite' if final else folder/'original.sqlite'
    assert digest(src) in (PIN,FINAL) and digest(orig)==PINS['legacy-1558/original.sqlite']
    with closing(sqlite3.connect(sealed(src),uri=True)) as db:
        db.execute('attach ? as raw',(sealed(orig),))
        db.execute('pragma temp_store=memory')
        db.executescript("""
        create temp table missing as select l.id,l.rfid,l.code,l.creat_time,l.type
         from main.consumableLog l where not exists
           (select 1 from main.stock_movement m where m.log_source_id='consumable_log&'||l.id);
        create unique index missing_id on missing(id);
        create index missing_tag on missing(rfid);
        create temp table hidden as select p.id,min(e.id) ex,min(e.created_at) removed_at
          from raw.pendingInboundOrder p join main.warehousingExclusion e on p.orderNo=e.orderNo
          where p.type='pending' and p.deleted_at is null and e.deleted_at is null and e.isRestored=0
          and (e.exclusionType='order' or (e.exclusionType='code' and p.code=e.code)
           or (e.exclusionType='rfid' and e.rfid=p.rfid)) group by p.id;
        create unique index hidden_id on hidden(id);
        create temp table scans as select d.rfid,min(d.firstScannedAt) first_scan,max(d.lastScannedAt) last_scan,
          count(*) scanned,count(case when t.status='closed' then 1 end) closed
          from main.inventory_task_detail d join main.inventory_task t on d.taskId=t.taskId
          where d.scanStatus='scanned' and d.deleted_at is null and t.deleted_at is null
           and d.rfid in (select rfid from missing) group by d.rfid;
        """)
        rows=db.execute("""select m.id,m.rfid,m.code,m.creat_time,m.type,p.id,p.orderNo,p.created_at,
                 h.ex,h.removed_at,s.first_scan,s.last_scan,coalesce(s.scanned,0),coalesce(s.closed,0),a.id,a.archived_at
          from missing m left join main.pendingInboundOrder p on m.rfid=p.rfid and p.type='pending' and p.deleted_at is null
          left join hidden h on h.id=p.id left join scans s on s.rfid=m.rfid
          left join main.inventory_archive a on a.rfid=m.rfid order by m.creat_time desc,m.id""").fetchall()
        assert len(rows)==len({r[0] for r in rows})==(4633 if final else 4476)
        tags={key(r[1]) for r in rows}
        def spd(view):
            base=folder.parent/'spd'
            name='view%d.jsonl'%view
            assert digest(base/name)==dict((fn,h) for h,fn in (line.split() for line in
                (base/'VIEW_SHA256SUMS').read_text().splitlines()))[name]
            with (base/name).open() as f:
                next(f)
                for i,line in enumerate(f,2):
                    tag,*values=json.loads(line)
                    if tag in tags: yield tag,i,values
        events=defaultdict(list)
        inbound=defaultdict(list)
        for t,n,(at,k,code,charge,refund) in spd(0):
            events[t,at[:19],int(k),code].append((n,charge,refund))
        for t,n,v in spd(1):
            inbound[t,v[1]].append((n,v[2]))
        buckets=defaultdict(list)
        totals=Counter()
        names={'已移除':'整单已移除','未移除':'仍在待上架范围','无待办':'无待办无库存','归档':'已有退库归档'}
        groups=defaultdict(set)
        for cid,rf,code,at,kind,pid,order,created,ex,removed,first,last,n,closed,aid,archived in rows:
            group='归档' if aid else '已移除' if ex else '未移除' if pid else '无待办'
            t=key(rf)
            hits=events[t,at,kind,key(code)]
            assert len(hits)==1
            line,charge,refund=hits[0]
            lines=[idx for idx,k in inbound[t,key(order)] if k==key(code)] if order else []
            groups[group].add(rf)
            totals[group,'消耗' if not kind else '退费']+=1
            buckets[group].append([names[group],cid,line,at,'退费' if kind else '消耗',pid,
                ';'.join(map(str,lines)),created,ex,removed,first,last,n,closed,aid,archived])
        header=['核对分组','消耗日志ID','SPD消耗文件行号','业务时间','方向','待入库ID','SPD入库文件行号','待办创建时间',
                '移除记录ID','移除时间','首次扫描','末次扫描','扫描明细数','其中已关闭盘点','归档ID','归档时间']
        for name,sections in [('去向逐笔核对',list(names)),('仍可见的待办核对',['未移除'])]:
            with (folder/(name+'.csv')).open('w',encoding='utf-8-sig',newline='') as f:
                writer=csv.writer(f)
                writer.writerow(header)
                for group in sections: writer.writerows(buckets[group])
        # On-site checklist contains only business order numbers, counts and times.
        # Keep it in the private local evidence folder, not in source control.
        display=[]
        for order,total,done,pending,linked,first,last,scans in db.execute("""
          select p.orderNo,count(*),sum(p.type='completed'),sum(p.type='pending'),
            count(m.id),min(m.creat_time),max(m.creat_time),count(s.rfid)
          from raw.pendingInboundOrder p left join hidden h using(id)
          left join missing m on m.rfid=p.rfid and p.type='pending' and h.ex is null
          left join scans s on s.rfid=m.rfid
          where p.deleted_at is null group by p.orderNo having count(m.id)>0 order by max(m.creat_time) desc"""):
            assert all(ch.isalnum() or ch in '-_' for ch in order)
            display.append((order,total,done,pending,linked,pending-linked,scans,first,last))
        assert len(display)==9 and sum(row[4] for row in display)==90 and sum(row[6] for row in display)==6
        assert display[0][4]==42 and display[0][-1]==display[0][-2]=='2026-12-15 09:25:20'
        report=['# 现场优先核对的 9 张 SPD 入库单','',
            '截至工控机 2026-12-15 15:52:24。每列按标签计数，不是包装件数或收费笔数。90 个标签都有对应的 SPD 消耗记录，本地没有上架流水。直送或急用是允许的流程。请按领用交接或直送记录核实实际去向。','',
            '重点核对第一行。42 个标签的消耗时间完全相同，需确认整批去向。另有两张单同时包含有消耗和无消耗的待办，不能整单销掉。','',
            '| SPD 单号 | 全单 | 已完成 | 待入库 | 待入库中已消耗 | 其余待入库 | 已消耗中有盘点扫描 | 最早消耗 | 最晚消耗 |',
            '|---|---:|---:|---:|---:|---:|---:|---|---|']
        for row in display: report.append('| `'+row[0]+'` | '+' | '.join(map(str,row[1:]))+' |')
        report+=['','[90 项逐笔索引](仍可见的待办核对.csv) 仅列内部 ID 和时间。未补入库，未更改待办。当前这份清单含业务单号，请留在现场使用。']
        path=folder/'现场核对9张单.md'
        path.write_text('\n'.join(report)+'\n')
        path.chmod(0o600)
        print('Orders / pending / consumed / balance / mixed:',len(display),sum(x[3] for x in display),
              sum(x[4] for x in display),sum(x[5] for x in display),sum(x[5]>0 for x in display))
        for group,items in buckets.items():
            print(group, '标签',len(groups[group]),'事件',len(items),'消耗',totals[group,'消耗'],'退费',totals[group,'退费'],
                  '有扫描的事件',sum(x[12]>0 for x in items),'已关闭盘点有扫描',sum(x[13]>0 for x in items),
                  '入库单同码匹配',sum(bool(x[6]) for x in items))
        print('其中12月15日未移除',Counter(x[4] for x in buckets['未移除'] if x[3].startswith('2026-12-15')))
        for schema in ('raw','main'):
            print(schema,'已移除 / 有库存 / 已有事件 / 待办数',
                  db.execute(f"""select h.ex is not null,i.id is not null, l.rfid is not null,count(*)
                  from {schema}.pendingInboundOrder p left join hidden h using(id)
                  left join {schema}.inventory i on i.rfid=p.rfid left join
                  (select distinct rfid from {schema}.consumableLog) l on l.rfid=p.rfid
                  where p.type='pending' and p.deleted_at is null group by 1,2,3""").fetchall())
if __name__=='__main__':
    review(Path(sys.argv[1]).resolve(strict=True))
