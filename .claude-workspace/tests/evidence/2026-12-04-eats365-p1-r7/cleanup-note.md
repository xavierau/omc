cleanup-before.log 03:32Z vs cleanup-after.log 03:34Z: int5db identical; memcf79 and coupons_cf79 differ.
Cause: the owner's test center ran on :3130 meanwhile: coupons 7cf2611d and e42e326d of member cf79 redeemed_at
03:33:46.756Z and 03:33:47.296Z (coupon/redeem lines in the owner's dev-app.log). My deletes were scoped to restaurant
cc878396 (slug r7-probe), counts: coupons 5, members 1, pos_integrations 1, integration_settings 0 (cascaded with the
integration), tenant_campaign_settings 1, restaurants 1. cleanup-leftover.log: 0 rows of mine remain.
