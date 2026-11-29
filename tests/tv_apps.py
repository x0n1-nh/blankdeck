"""Synthetic app lists for the fake TVs. A retail TV always lists many apps besides ours."""

SYSTEM_APPS = "\n".join(f"app_id=org.tizen.system{n:02d} app_title=System{n:02d}" for n in range(12))


def tv_list(*lines):
    return "\n".join([SYSTEM_APPS, *lines])
