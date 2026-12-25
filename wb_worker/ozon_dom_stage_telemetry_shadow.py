"""Dormant stage-specific transport telemetry helper; never performs I/O itself.
Inject existing authenticated same-payload POST only in a reviewed explicit route.
No raw response, credentials, source key/digest, records or private exception text.
"""
from __future__ import annotations
import time
class UnverifiedReceipt(RuntimeError):
    pass
def stage_post(stage, payload, post, emit=print, now=time.monotonic):
    if stage not in ("PLAN","APPLY"):
        raise ValueError("invalid stage")
    started=now()
    emit("OZDOM_PILOT_STAGE="+stage+";state=START")
    try:
        result=post(payload)
    except Exception:
        emit("OZDOM_PILOT_STAGE="+stage+";state=RESPONSE_UNVERIFIED;elapsed_ms="+str(max(0,round((now()-started)*1000))))
        raise UnverifiedReceipt("OZDOM_ATOMIC_"+stage+"_RESPONSE_UNVERIFIED") from None
    emit("OZDOM_PILOT_STAGE="+stage+";state=RESPONSE_RECEIVED;elapsed_ms="+str(max(0,round((now()-started)*1000))))
    return result
def stage_validated(stage, emit=print):
    if stage not in ("PLAN","APPLY"):
        raise ValueError("invalid stage")
    # Call only after original exact scope/receipt checks; receipt alone
    # never counts as verification and native readback is still independent.
    emit("OZDOM_PILOT_STAGE="+stage+";state=VERIFIED")
