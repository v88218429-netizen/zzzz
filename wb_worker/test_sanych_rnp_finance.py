from datetime import date
import unittest
from sanych_rnp_finance import normalize


class TestFinance(unittest.TestCase):
    def row(self, i, op, **x):
        return {"reportId":1,"rrdId":i,"sellerOperName":op,"rrDate":"2026-12-21T00:00:00","nmId":101,**x}

    def test_payout_returns_and_no_double_charges(self):
        rows=[
            self.row(1,"Продажа",quantity=2,retailPriceWithDisc=240,retailAmount=200,forPay=180),
            self.row(2,"Возврат",quantity=1,retailPriceWithDisc=100,retailAmount=80,forPay=70),
            self.row(3,"Доставка",deliveryService=15,rebillLogisticCost=8),
            self.row(4,"Хранение",paidStorage=4),
            self.row(5,"Штраф",penalty=3),
            self.row(6,"Удержание",deduction=51,nmId=0),
            self.row(7,"Приемка",paidAcceptance=2),
            self.row(8,"Продажа",quantity=100,rrDate="2026-12-20")
        ]
        self.assertEqual(normalize(rows,date(2026,12,21)),[
            [0,1,1,140,120,110,100,15,3,4,2,51,8],
            [101,1,1,140,120,110,100,15,3,4,2,0,8],
        ])

    def test_no_source_does_not_fake_store_zero(self):
        self.assertEqual(normalize([],date(2026,12,21)),[])

    def test_missing_payout_is_unknown(self):
        rows=normalize([self.row(1,"Продажа",quantity=1,retailPriceWithDisc=240,retailAmount=200)],date(2026,12,21))
        self.assertEqual([x[5] for x in rows],[None,None])

    def test_duplicate_identity_rejected(self):
        row=self.row(1,"Продажа",quantity=1,retailPriceWithDisc=240,retailAmount=200,forPay=180)
        with self.assertRaises(ValueError):
            normalize([row,row],date(2026,12,21))


if __name__ == "__main__":
    unittest.main()
