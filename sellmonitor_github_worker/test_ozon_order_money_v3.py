from pathlib import Path
from decimal import Decimal, InvalidOperation
import re, textwrap
p=Path(__file__).resolve().parents[1]/'.github/workflows/ozon-summary-orders-sync.yml'
source=p.read_text()
blocks=re.findall(r"^          python - <<'PY'\n(.*?)^          PY$",source,re.M|re.S)
assert blocks
for i,b in enumerate(blocks): compile(textwrap.dedent(b),f'inline-{i}','exec')
a=source.index('                  def order_amount_minor(')
b=source.index('                  def register_posting(',a)
ns={'Decimal':Decimal,'InvalidOperation':InvalidOperation,'records_by_key':{}}
exec(textwrap.dedent(source[a:b]),ns)
f=ns['order_amount_minor']
assert f({'price':{'currency':'RUB','amount':'123.45'}},1)==12345
assert f({'price':{'currency':'RUB','amount':'0.00'}},1)==0
for price in ({'currency':'RUB','amount':'123.456'}, {'currency':'USD','amount':'1'}, {'currency':'RUB','amount':'-1'}, {'currency':'RUB','amount':'NaN'}, {'currency':'RUB','amount':10},None):
    assert f({'price':price},1) is None
assert f({'price':{'currency':'RUB','amount':'10'}},2) is None
g=ns['register_product']
g({'price':{'currency':'RUB','amount':'1.05'}},'1','2026-12-23','p','o','a','1','x',1)
g({'price':{'currency':'RUB','amount':'2.05'}},'1','2026-12-23','p','o','a','1','x',1)
g({'price':{'currency':'RUB','amount':'2.05'}},'1','2026-12-23','p','o','a','1','x',2)
row=next(iter(ns['records_by_key'].values()))
assert row=={'title':'x','qty':4,'priced_qty':2,'amount_minor':310}
print('PASS Python inline compile, exact Decimal minors, invalid/unknown and quantity coverage')
