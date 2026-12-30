"""Bridge synthetic integer days to December dates. No external effects."""
import sys,json
from pathlib import Path
lab=Path(__file__).resolve().parents[2]/'enterprise-ai-systems-lab/products-stage'
sys.path[:0]=[str(lab/'datachronos'),str(lab/'incident-atlas/v3')]
from engine import Warehouse

w=Warehouse(n=3)
for op,day in [('insert',1),('update',15)]:
    w.apply([dict(op=op,id=500,account=1,day=day,amount_cents=50000)])
rows=w.db.execute('SELECT day, amount_cents,valid_from,valid_to FROM event_revision WHERE event_id=500 ORDER BY valid_from').fetchall()
assert rows==[(1,50000,1,2),(15,50000,2,None)]
w.close()
print(json.dumps([dict(date=f'2026-12-{day:02}',amount=cents//100,version=v) for day,cents,v,_ in rows]))
