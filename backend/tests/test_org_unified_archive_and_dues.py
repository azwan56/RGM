import os
import sys
import time
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from main import app
from utils.local_store import DB_PATH, LocalStore

assert DB_PATH.startswith("/tmp/") or "test" in os.path.basename(DB_PATH).lower(), (
    f"Unsafe DB_PATH for tests: {DB_PATH}"
)

client = TestClient(app)


def test_org_unified_archive_dues_and_subclub_additional_fees():
    ts = int(time.time() * 1000)
    org_owner = f"org_own_{ts}"
    org_admin = f"org_adm_{ts}"
    cap_a = f"cap_a_{ts}"
    cap_b = f"cap_b_{ts}"
    runner_uid = f"runner_{ts}"

    LocalStore.upsert_profile(org_owner, {"display_name": "大群主理人", "garmin_connected": 1})
    LocalStore.upsert_profile(org_admin, {"display_name": "大群管理员", "garmin_connected": 1})
    LocalStore.upsert_profile(cap_a, {"display_name": "A分团团长", "garmin_connected": 1})
    LocalStore.upsert_profile(cap_b, {"display_name": "B分团团长", "garmin_connected": 1})
    LocalStore.upsert_profile(runner_uid, {"display_name": "跨团跑友小王", "garmin_connected": 1})

    org = LocalStore.create_organization(
        name=f"复旦戈统一测试大群_{ts}",
        invite_code=f"ORG{ts % 100000}",
        owner_id=org_owner,
        join_mode="free",
    )
    org_id = org["id"]

    # Join org_admin & runner into Organization, promote org_admin to admin
    LocalStore.join_organization(
        user_id=org_admin,
        invite_code=org["invite_code"],
        real_name="管理甲",
        gender="male",
        date_of_birth="1985-05-10",
        class_name="EMBA20级",
        phone="13800000001",
    )
    LocalStore.update_org_member_role(org_id, org_admin, "admin", org_owner)
    LocalStore.join_organization(
        user_id=runner_uid,
        invite_code=org["invite_code"],
        real_name="王跑跑",
        gender="female",
        date_of_birth="1992-06-15",
        class_name="MBA22级",
        phone="13900000002",
    )

    # Create Sub-Club A and Sub-Club B bound to Org
    club_a = LocalStore.create_club(owner_id=cap_a, name=f"A分团_{ts}", city="上海")
    club_b = LocalStore.create_club(owner_id=cap_b, name=f"B分团_{ts}", city="上海")
    LocalStore.update_club(club_a["id"], {"org_id": org_id})
    LocalStore.update_club(club_b["id"], {"org_id": org_id})
    LocalStore.join_club_by_id(runner_uid, club_a["id"])
    LocalStore.join_club_by_id(runner_uid, club_b["id"])

    # 1. Non-admin runner gets 403 when updating Org unified config
    denied = client.put(
        f"/api/org/{org_id}/archive-dues/config",
        json={"operator_uid": runner_uid, "unified_archive_enabled": True},
    )
    assert denied.status_code == 403

    # 2. Org Admin enables unified archive & unified dues with custom rules, doc, and fixed_end_ym ("2027-02")
    org_cfg_res = client.put(
        f"/api/org/{org_id}/archive-dues/config",
        json={
            "operator_uid": org_admin,
            "unified_archive_enabled": True,
            "unified_dues_enabled": True,
            "field_rules": [
                {"field": "real_name", "label": "真实姓名", "mode": "required"},
                {"field": "emergency_contact_name", "label": "紧急联系人姓名", "mode": "required"},
                {"field": "emergency_contact_phone", "label": "紧急联系人电话", "mode": "required"},
                {"field": "clothing_size", "label": "队服尺码", "mode": "required"},
                {"field": "shoe_size", "label": "跑鞋尺码", "mode": "optional"},
                {"field": "health_declaration", "label": "健康安全承诺书", "mode": "required"},
            ],
            "health_declaration_doc": {
                "title": "大群统一安全声明",
                "content": "第一条 本声明适用于全大群及下属各分跑团。\n第二条 科学参跑，自担风险。",
            },
            "dues_config": {
                "title": "复旦戈大群年度统一会费",
                "amount_yuan": 500,
                "period_label": "2026-2027学年",
                "validity_mode": "fixed_end_ym",
                "valid_until_ym": "2027-02",
                "description": "全大群通用会费，直转大群账户",
            },
        },
    )
    assert org_cfg_res.status_code == 200
    oc = org_cfg_res.json()
    assert oc["unified_archive_enabled"] is True
    assert oc["unified_dues_enabled"] is True
    assert oc["dues_config"]["enabled"] is True
    assert oc["dues_config"]["valid_until_preview"] == "2027-02-28"
    assert oc["health_declaration_doc"]["title"] == "大群统一安全声明"

    # Preserve legacy Org join field rules untouched
    legacy_rules = LocalStore.get_org_field_rules(org_id)
    assert isinstance(legacy_rules, list) and len(legacy_rules) > 0

    # 3. Sub-Club A and Sub-Club B inherit Org's unified field rules & health declaration doc
    cfg_a = client.get(f"/api/team/{club_a['id']}/member-archive/config").json()
    cfg_b = client.get(f"/api/team/{club_b['id']}/member-archive/config").json()
    assert cfg_a["org_unified_archive"]["enabled"] is True
    assert cfg_a["org_unified_dues"]["enabled"] is True
    assert cfg_a["health_declaration_doc"]["title"] == "大群统一安全声明"
    assert cfg_b["health_declaration_doc"]["title"] == "大群统一安全声明"

    # Sub-Club A captain configures an independent additional fee ("分团团服费 ¥99", valid_until_ym="2026-12"),
    # and attempts to overwrite field_rules/doc -> unified rules must stay locked to Org while sub-club dues saves!
    cap_a_cfg = client.put(
        f"/api/team/{club_a['id']}/member-archive/config",
        json={
            "operator_uid": cap_a,
            "field_rules": [{"field": "real_name", "label": "被篡改字段", "mode": "optional"}],
            "health_declaration_doc": {"title": "篡改标题", "content": "篡改内容"},
            "dues_config": {
                "enabled": True,
                "title": "A分团专属团服与补给费",
                "amount_yuan": 99,
                "period_label": "2026秋季",
                "validity_mode": "fixed_end_ym",
                "valid_until_ym": "2026-12",
            },
        },
    )
    assert cap_a_cfg.status_code == 200
    ca_json = cap_a_cfg.json()
    assert ca_json["health_declaration_doc"]["title"] == "大群统一安全声明"
    assert ca_json["dues_config"]["enabled"] is True
    assert ca_json["dues_config"]["amount_yuan"] == 99.0
    assert ca_json["dues_config"]["valid_until_preview"] == "2026-12-31"

    # 4. Runner saves archive once via Sub-Club A -> shared immediately in Sub-Club B and Org Roster
    prof_res = client.post(
        f"/api/team/{club_a['id']}/member-archive/my-profile",
        json={
            "user_id": runner_uid,
            "real_name": "王跑跑",
            "emergency_contact_name": "王爸爸",
            "emergency_contact_phone": "13700137000",
            "clothing_size": "M",
            "shoe_size": "38.5",
            "health_declaration": True,
        },
    )
    assert prof_res.status_code == 200

    roster_b = client.get(
        f"/api/team/{club_b['id']}/member-archive/roster?operator_uid={cap_b}"
    ).json()
    runner_b = next(r for r in roster_b["roster"] if r["user_id"] == runner_uid)
    assert runner_b["archive_completed"] is True
    assert runner_b["archive"]["real_name"] == "王跑跑"
    assert runner_b["archive"]["clothing_size"] == "M"
    assert runner_b["archive"]["emergency_contact_name"] == "王爸爸"

    roster_org = client.get(
        f"/api/org/{org_id}/archive-dues/roster?operator_uid={org_admin}"
    ).json()
    runner_org = next(r for r in roster_org["roster"] if r["user_id"] == runner_uid)
    assert runner_org["archive_completed"] is True
    assert runner_org["archive"]["shoe_size"] == "38.5"
    assert set(runner_org["sub_clubs"]) >= {club_a["name"], club_b["name"]}

    # 5. Dual-layer dues independence:
    # 5a. Runner pays Org unified dues & Org Admin approves -> valid_until 2027-02-28
    sub_org = client.post(
        f"/api/org/{org_id}/dues/submit",
        json={
            "user_id": runner_uid,
            "proof_image_url": "/uploads/org_proof.png",
            "payer_note": "大群统一会费转账 王跑跑",
        },
    )
    assert sub_org.status_code == 200
    org_rec_id = sub_org.json()["record"]["id"]
    ver_org = client.post(
        f"/api/org/{org_id}/dues/{org_rec_id}/verify",
        json={"operator_uid": org_admin, "action": "approve"},
    )
    assert ver_org.status_code == 200
    assert ver_org.json()["record"]["status"] == "paid"
    assert ver_org.json()["record"]["valid_until"] == "2027-02-28"

    # 5b. Check Sub-Club A & B: Org dues is "paid", Sub-Club A additional fee is still "unpaid"
    roster_a1 = client.get(
        f"/api/team/{club_a['id']}/member-archive/roster?operator_uid={cap_a}"
    ).json()
    ra1 = next(r for r in roster_a1["roster"] if r["user_id"] == runner_uid)
    assert ra1["org_dues_status"] == "paid"
    assert ra1["org_dues_record"]["valid_until"] == "2027-02-28"
    assert ra1["dues_status"] == "unpaid"

    # 5c. Runner pays Sub-Club A additional fee & Captain A approves -> valid_until 2026-12-31
    sub_a = client.post(
        f"/api/team/{club_a['id']}/dues/submit",
        json={
            "user_id": runner_uid,
            "proof_image_url": "/uploads/club_a_jersey.png",
            "payer_note": "A分团团服费",
        },
    )
    assert sub_a.status_code == 200
    club_rec_id = sub_a.json()["record"]["id"]
    ver_a = client.post(
        f"/api/team/{club_a['id']}/dues/{club_rec_id}/verify",
        json={"operator_uid": cap_a, "action": "approve"},
    )
    assert ver_a.status_code == 200
    assert ver_a.json()["record"]["valid_until"] == "2026-12-31"

    roster_a2 = client.get(
        f"/api/team/{club_a['id']}/member-archive/roster?operator_uid={cap_a}"
    ).json()
    ra2 = next(r for r in roster_a2["roster"] if r["user_id"] == runner_uid)
    assert ra2["org_dues_status"] == "paid"
    assert ra2["dues_status"] == "paid"
    assert ra2["dues_record"]["valid_until"] == "2026-12-31"
    assert roster_a2["summary"]["org_paid_count"] >= 1
    assert roster_a2["summary"]["total_collected_yuan"] == 99.0

    # 6. CSV Exports for both Org and Sub-Club A
    org_csv = client.get(f"/api/org/{org_id}/archive-dues/export?operator_uid={org_admin}")
    assert org_csv.status_code == 200
    assert "所属分跑团" in org_csv.text
    assert "王跑跑" in org_csv.text
    assert "2027-02-28" in org_csv.text

    club_csv = client.get(f"/api/team/{club_a['id']}/member-archive/export?operator_uid={cap_a}")
    assert club_csv.status_code == 200
    assert "本团另收费状态" in club_csv.text
    assert "大群统一会费状态" in club_csv.text
    assert "2026-12-31" in club_csv.text



def test_subclub_inherits_org_profile_and_id_card_passport_controls():
    import json
    import sqlite3

    ts = int(time.time() * 1000) + 777
    org_owner = f"inh_owner_{ts}"
    admin_uid = f"inh_admin_{ts}"
    cap_uid = f"inh_cap_{ts}"
    runner_uid = f"inh_runner_{ts}"
    other_uid = f"inh_other_{ts}"

    for uid, name in (
        (org_owner, "继承测试主理人"),
        (admin_uid, "继承测试管理员"),
        (cap_uid, "分团团长"),
        (runner_uid, "戈友跑者"),
        (other_uid, "同群路人甲"),
    ):
        LocalStore.upsert_profile(uid, {"display_name": name, "garmin_connected": 1})

    org = LocalStore.create_organization(
        name=f"资料继承测试大群_{ts}",
        invite_code=f"INH{ts % 100000}",
        owner_id=org_owner,
        join_mode="free",
    )
    org_id = org["id"]

    # 1. Default org field rules include both id_card ("身份证号码") and passport_number ("护照号码"), non-required by default
    rules_res = client.get(f"/api/org/{org_id}/field-rules")
    assert rules_res.status_code == 200
    rules_map = {r["field"]: r for r in rules_res.json()["field_rules"]}
    assert rules_map["id_card"]["label"] == "身份证号码"
    assert rules_map["id_card"]["required"] is False
    assert rules_map["passport_number"]["label"] == "护照号码"
    assert rules_map["passport_number"]["required"] is False

    # Join admin, runner, other into org
    LocalStore.join_organization(
        user_id=admin_uid,
        invite_code=org["invite_code"],
        real_name="管理乙",
        gender="male",
        date_of_birth="1986-01-01",
        class_name="EMBA21",
        phone="13811110001",
    )
    LocalStore.update_org_member_role(org_id, admin_uid, "admin", org_owner)

    LocalStore.join_organization(
        user_id=runner_uid,
        invite_code=org["invite_code"],
        real_name="陈远征",
        gender="male",
        date_of_birth="1990-03-18",
        class_name="EMBA23",
        phone="13822220002",
    )
    LocalStore.join_organization(
        user_id=other_uid,
        invite_code=org["invite_code"],
        real_name="赵路人",
        gender="female",
        date_of_birth="1993-09-09",
        class_name="MBA24",
    )

    # 2. Admin sets id_card & passport_number to REQUIRED -> runner missing both gets status temporary
    new_rules = rules_res.json()["field_rules"]
    for r in new_rules:
        if r["field"] in ("id_card", "passport_number"):
            r["required"] = True
            r["hidden"] = False
            r["mode"] = "required"
    upd_rules = client.put(
        f"/api/org/{org_id}/field-rules",
        json={"operator_uid": admin_uid, "field_rules": new_rules},
    )
    assert upd_rules.status_code == 200

    st_before = LocalStore.check_org_member_status(org_id, runner_uid)
    missing_keys = {m["field"] for m in st_before["missing_fields"]}
    assert "id_card" in missing_keys
    assert "passport_number" in missing_keys

    # 3. Runner updates org profile with id_card + passport_number + clothing_size + emergency_contact
    upd_prof = client.post(
        f"/api/org/{org_id}/members/update-profile",
        json={
            "user_id": runner_uid,
            "id_card": "310101199003181234",
            "passport_number": "E12345678",
            "emergency_contact": "陈妈妈 13988887777",
            "clothing_size": "L",
        },
    )
    assert upd_prof.status_code == 200
    st_after = LocalStore.check_org_member_status(org_id, runner_uid)
    assert not st_after["missing_fields"]

    # Verify passport_number is encrypted at rest inside organization_members.extra_data
    with sqlite3.connect(DB_PATH) as conn:
        raw_extra = conn.execute(
            "SELECT extra_data FROM organization_members WHERE org_id = ? AND user_id = ?",
            (org_id, runner_uid),
        ).fetchone()[0]
    parsed_extra = json.loads(raw_extra)
    assert str(parsed_extra["passport_number"]).startswith("enc:v1:")

    # Verify masking rules across self / admin / peer member
    my_orgs = client.get(f"/api/org/my-orgs/{runner_uid}").json()["organizations"]
    cur_org = next(o for o in my_orgs if o["id"] == org_id)
    assert cur_org["id_card"] == "310101199003181234"
    assert cur_org["passport_number"] == "E12345678"

    adm_members = client.get(f"/api/org/{org_id}/members?operator_uid={admin_uid}").json()["members"]
    adm_runner = next(m for m in adm_members if m["user_id"] == runner_uid)
    assert adm_runner["id_card"] == "310101********1234"
    assert adm_runner["passport_number"] == "E1*****78"

    peer_members = client.get(f"/api/org/{org_id}/members?operator_uid={other_uid}").json()["members"]
    peer_runner = next(m for m in peer_members if m["user_id"] == runner_uid)
    assert "id_card" not in peer_runner
    assert "passport_number" not in peer_runner

    # 4. Inheritance WITHOUT unified_archive_enabled: sub-club automatically inherits Org fields!
    club = LocalStore.create_club(owner_id=cap_uid, name=f"继承分团_{ts}", city="上海")
    LocalStore.update_club(club["id"], {"org_id": org_id})
    LocalStore.join_club_by_id(runner_uid, club["id"])

    # Enable id_card & passport_number display in sub-club field rules while unified_archive_enabled remains False
    sub_cfg_upd = client.put(
        f"/api/team/{club['id']}/member-archive/config",
        json={
            "operator_uid": cap_uid,
            "field_rules": [
                {"field": "real_name", "label": "真实姓名", "mode": "required"},
                {"field": "phone", "label": "手机号码", "mode": "required"},
                {"field": "emergency_contact_name", "label": "紧急联系人姓名", "mode": "required"},
                {"field": "emergency_contact_phone", "label": "紧急联系人电话", "mode": "required"},
                {"field": "clothing_size", "label": "队服尺码", "mode": "optional"},
                {"field": "shoe_size", "label": "跑鞋尺码", "mode": "optional"},
                {"field": "id_card", "label": "身份证号码", "mode": "required"},
                {"field": "passport_number", "label": "护照号码", "mode": "required"},
            ],
        },
    )
    assert sub_cfg_upd.status_code == 200
    assert sub_cfg_upd.json()["org_unified_archive"]["enabled"] is False

    # Runner sees all Org-maintained fields inherited immediately without filling sub-club form
    self_roster = client.get(
        f"/api/team/{club['id']}/member-archive/roster?operator_uid={runner_uid}"
    ).json()
    self_row = next(r for r in self_roster["roster"] if r["user_id"] == runner_uid)
    assert self_row["inherited_from_org"] is True
    assert self_row["archive_completed"] is True
    assert self_row["archive"]["real_name"] == "陈远征"
    assert self_row["archive"]["phone"] == "13822220002"
    assert self_row["archive"]["id_card"] == "310101199003181234"
    assert self_row["archive"]["passport_number"] == "E12345678"
    assert self_row["archive"]["clothing_size"] == "L"
    assert self_row["archive"]["emergency_contact_name"] == "陈妈妈"
    assert self_row["archive"]["emergency_contact_phone"] == "13988887777"

    # Runner only adds shoe_size="42" in sub-club (omitting real_name/phone/id_card/passport_number) -> inherits & passes!
    save_sub = client.post(
        f"/api/team/{club['id']}/member-archive/my-profile",
        json={"user_id": runner_uid, "shoe_size": "42"},
    )
    assert save_sub.status_code == 200
    sp = save_sub.json()["profile"]
    assert sp["shoe_size"] == "42"
    assert sp["real_name"] == "陈远征"
    assert sp["id_card"] == "310101199003181234"
    assert sp["passport_number"] == "E12345678"

    csv_sub = client.get(f"/api/team/{club['id']}/member-archive/export?operator_uid={cap_uid}")
    assert csv_sub.status_code == 200
    assert "身份证号,护照号" in csv_sub.text
    assert "310101********1234,E1*****78" in csv_sub.text

    # 5. Admin toggles passport_number=hidden and id_card=optional in both field-rules & archive-dues/config
    for r in new_rules:
        if r["field"] == "passport_number":
            r["required"] = False
            r["hidden"] = True
            r["mode"] = "hidden"
        elif r["field"] == "id_card":
            r["required"] = False
            r["hidden"] = False
            r["mode"] = "optional"
    assert client.put(
        f"/api/org/{org_id}/field-rules",
        json={"operator_uid": admin_uid, "field_rules": new_rules},
    ).status_code == 200
    assert client.put(
        f"/api/org/{org_id}/archive-dues/config",
        json={"operator_uid": admin_uid, "field_rules": new_rules},
    ).status_code == 200
    st_toggled = LocalStore.check_org_member_status(org_id, other_uid)
    other_missing = {m["field"] for m in st_toggled["missing_fields"]}
    assert "id_card" not in other_missing
    assert "passport_number" not in other_missing
