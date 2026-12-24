import unittest,decimal
from wb_cohort_lag_collector import *
D0='2026-12-20T08:00:00+03:00';D1='2026-12-21T08:00:00+03:00';D2='2026-12-22T08:00:00+03:00'
def o(id,status='created',created=D0,updated=D0,nm=123):
 return {'srid':id,'nmId':nm,'chrtId':1,'createdAt':created,'updatedAt':updated,'status':status,'sellerPrice':'100','cancelType':None,'isMp':True,'warehouseName':'S'}
def f(rrd,srid,kind='К клиенту при продаже',cost='44.2',nm=123):
 return {'reportId':5,'rrdId':rrd,'currency':'RUB','srid':srid,'nmId':nm,'rrDate':'2026-12-20','deliveryService':cost,'penalty':'0','paidStorage':'0','paidAcceptance':'0','forPay':'0','bonusTypeName':kind}
class Fake:
 def __init__(self,replies):self.replies=iter(replies);self.calls=[]
 def request(self,url,body):self.calls.append((url,body));return next(self.replies)
class Test(unittest.TestCase):
 def test_dry(self):run(type('A',(),{'live_readonly':False,'store':'AP'})())
 def test_new_and_old(self):
  _,p=merge_orders('AP',[],[o('old')])
  old,new=merge_orders('AP',list(p.values()),[o('old','buyout',D0,D1),o('new','cancel',D1,D1)])
  fm=merge_finance('AP',[],[f(1,'old'),f(2,'new','От клиента при отмене','26')])
  s,_=snapshot('AP','2026-12-21T09:00:00+03:00',old,new,fm,'2026-12-01',True,D0)
  a,b=s
  self.assertEqual(a['orderDate'],'2026-12-20');self.assertEqual(a['old_active_carry'],1);self.assertEqual(a['newly_resolved_old_active'],1);self.assertEqual(a['retained_buyouts'],1);self.assertEqual(a['finance_completed_logistics'],decimal.Decimal('44.2'))
  self.assertEqual(b['orderDate'],'2026-12-21');self.assertEqual(b['new_orders_since_snapshot'],1);self.assertEqual(b['newly_resolved_new_orders'],1);self.assertEqual(b['cancel'],1)
 def test_active_cost(self):
  _,n=merge_orders('AA',[],[o('a')]);fm=merge_finance('AA',[],[f(1,'a'),f(2,'unmatched')]);s,b=snapshot('AA',D1,{},n,fm,'2026-12-01',True)
  self.assertEqual(s[0]['known_active'],1);self.assertIsNone(s[0]['buyout_among_completed']);self.assertEqual(s[0]['finance_active_logistics'],decimal.Decimal('44.2'));self.assertEqual(b,1);self.assertFalse(s[0]['transition_counts_available'])
 def test_late_return(self):
  _,n=merge_orders('AP',[],[o('a','buyout',D0,D1)]);old,new=merge_orders('AP',list(n.values()),[o('a','returnDefective',D0,D2)])
  s,_=snapshot('AP',D2,old,new,{},'2026-12-01',True,D1);q=s[0];self.assertEqual(q['late_returns'],1);self.assertEqual(q['ever_bought_observed'],1);self.assertEqual(q['retained_buyouts'],0);self.assertEqual(q['returnDefective'],1);self.assertEqual(q['newly_resolved'],0)
 def test_maturity(self):
  start='2026-10-24T08:00:00+03:00';asof='2026-12-23T09:00:00+03:00';_,n=merge_orders('AP',[],[o(str(i),'buyout' if i<29 else 'created',start,start) for i in range(30)])
  s,_=snapshot('AP',asof,{},n,{},'2026-10-24',True);self.assertTrue(s[0]['mature_eligible']);self.assertAlmostEqual(s[0]['final_candidate_buyout_rate'],29/30)
  s,_=snapshot('AP',asof,{},n,{},'2026-10-25',True);self.assertFalse(s[0]['mature_eligible'])
 def test_duplicate_order(self):
  with self.assertRaises(CoverageError):merge_orders('AP',[],[o('a'),o('a')])
 def test_foreign(self):
  _,p=merge_orders('AP',[],[o('a')])
  with self.assertRaises(CoverageError):merge_orders('AA',list(p.values()),[])
 def test_stale(self):
  _,p=merge_orders('AP',[],[o('a','buyout',D0,D1)]);_,n=merge_orders('AP',list(p.values()),[o('a')]);self.assertEqual(n[('AP','a','123')]['status'],'buyout')
 def test_rrd_duplicate(self):
  with self.assertRaises(CoverageError):merge_finance('AP',[],[f(1,'a'),f(1,'a')])
 def test_rrd_distinct(self):
  x=merge_finance('AP',[],[f(1,'a'),f(2,'a')]);self.assertEqual(len(x),2);self.assertEqual(sum(dec(r['deliveryService']) for r in x.values()),decimal.Decimal('88.4'))
 def test_recon(self):
  x=merge_finance('AP',[],[f(1,'a')]);rep={'reportId':5,'currency':'RUB','deliveryServiceSum':'44.20','penaltySum':0,'paidStorageSum':0,'paidAcceptanceSum':0}
  self.assertEqual(reports_reconcile([rep],list(x.values())),[['5','RUB',1]])
  rep['deliveryServiceSum']='44.3'
  with self.assertRaises(CoverageError):reports_reconcile([rep],list(x.values()))
 def test_order_terminal(self):
  def page(rows,snap='abc'):return (200,{'data':{'snapshotTime':snap,'currency':'RUB','orders':rows}})
  c=Fake([page([o('a')]),page([])]);r,s=fetch_orders(c,D0,D1);self.assertEqual(len(r),1);self.assertEqual(c.calls[1][1]['pagination']['snapshotTime'],'abc')
  c=Fake([page([o('a')]),page([],'different')])
  with self.assertRaises(CoverageError):fetch_orders(c,D0,D1)
 def test_fin_terminal(self):
  rep={'reportId':5,'currency':'RUB','deliveryServiceSum':'44.20','penaltySum':0,'paidStorageSum':0,'paidAcceptanceSum':0}
  c=Fake([(200,[rep]),(200,[f(1,'a')]),(204,None)]);_,x,checks=fetch_finance(c,'2026-12-20','2026-12-20');self.assertEqual(len(x),1);self.assertEqual(checks,[['5','RUB',1]])
 def test_encrypt(self):
  a=pack({'store':'AP','history':[1]},'test-only');self.assertNotIn(b'history',a);self.assertEqual(unpack(a,'test-only')['history'],[1])
  with self.assertRaises(Exception):unpack(a[:-1]+bytes([a[-1]^1]),'test-only')
if __name__=='__main__':unittest.main()
