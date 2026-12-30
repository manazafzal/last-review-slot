"""Generate a fully offline viewer of the experiment. No browser-side computation required beyond table lookup."""
from study import OUT,FAMILIES,strategy,evaluate,product,json
def build():
    table={}
    for f,w in FAMILIES.items():
        for r,a,b,c in product(range(1,5),range(2,5),range(2,5),range(2,5)):
            d=dict(A=a,B=b,C=c)
            res,_=evaluate(d,w,r)
            table[f+str(r)+str(a)+str(b)+str(c)]=[res,strategy(res['shared_prefix'][0],w,d,r)]
    assert len(table)==432
    (OUT/'Explore.html').write_text((OUT/'template.txt').read_text().replace('/*DATA*/',json.dumps(table,separators=(',',':'))))
if __name__=='__main__':build()
