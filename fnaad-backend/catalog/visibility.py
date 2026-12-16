from django.db.models import Q
from django.utils import timezone

from billing.models import Subscription


def public_artist_subscription_filter(now=None, prefix="artist__"):
    now = now or timezone.now()
    return (
        Q(**{f"{prefix}subscription__isnull": True})
        | Q(
            **{
                f"{prefix}subscription__status": Subscription.STATUS_TRIAL,
                f"{prefix}subscription__trial_end_date__gte": now,
            }
        )
        | Q(
            **{
                f"{prefix}subscription__status": Subscription.STATUS_ACTIVE,
                f"{prefix}subscription__current_period_end__gte": now,
            }
        )
    )
