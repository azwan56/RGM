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


def test_club_archive_custom_fields_dues_proof_verify_manual_remind_and_csv():
    ts = int(time.time() * 1000)
    owner_uid = f"cad_owner_{ts}"
    m1_uid = f"cad_m1_{ts}"
    m2_uid = f"cad_m2_{ts}"
    outsider_uid = f"cad_out_{ts}"

    LocalStore.upsert_profile(owner_uid, {"display_name": "会费团长", "garmin_connected": 1})
    LocalStore.upsert_profile(m1_uid, {"display_name": "缴费队员A", "garmin_connected": 1})
    LocalStore.upsert_profile(m2_uid, {"display_name": "线下队员B", "garmin_connected": 1})
    LocalStore.upsert_profile(outsider_uid, {"display_name": "外部路人", "garmin_connected": 1})

    club = LocalStore.create_club(owner_id=owner_uid, name=f"会费直收测试团_{ts}", city="杭州")
    club_id = club["id"]
    LocalStore.join_club_by_id(m1_uid, club_id)
    LocalStore.join_club_by_id(m2_uid, club_id)

    # 1. Owner updates field rules and dues config (zero-intermediary model)
    cfg_res = client.put(
        f"/api/team/{club_id}/member-archive/config",
        json={
            "operator_uid": owner_uid,
            "field_rules": [
                {"field": "real_name", "label": "真实姓名", "required": True, "hidden": False, "mode": "required"},
                {"field": "phone", "label": "手机号", "required": True, "hidden": False, "mode": "required"},
                {"field": "id_card", "label": "身份证号", "required": False, "hidden": False, "mode": "optional"},
                {"field": "clothing_size", "label": "服装尺码", "required": True, "hidden": False, "mode": "required"},
                {"field": "health_declaration", "label": "健康安全声明", "required": True, "hidden": False, "mode": "required"},
            ],
            "dues_config": {
                "enabled": True,
                "title": "2026年度精英团会费",
                "amount_yuan": 299,
                "period_label": "2026年度",
                "valid_days": 365,
                "bank_account_info": "招商银行杭州支行 6225880123456789 李四",
                "description": "转账请备注真实姓名+手机号",
            },
        },
    )
    assert cfg_res.status_code == 200
    assert cfg_res.json()["dues_config"]["amount_yuan"] == 299

    # 2. Member1 fills encrypted archive fields (PII id_card & phone encrypted at rest)
    prof_res = client.post(
        f"/api/team/{club_id}/member-archive/my-profile",
        json={
            "user_id": m1_uid,
            "real_name": "张三",
            "phone": "13812345678",
            "id_card": "330102199001011234",
            "clothing_size": "L",
            "health_declaration": True,
        },
    )
    assert prof_res.status_code == 200
    assert prof_res.json()["profile"]["real_name"] == "张三"

    # Regular member sees only self; outsider receives 403
    self_roster = client.get(f"/api/team/{club_id}/member-archive/roster?operator_uid={m1_uid}")
    assert self_roster.status_code == 200
    assert len(self_roster.json()["roster"]) == 1
    assert self_roster.json()["roster"][0]["user_id"] == m1_uid

    denied_res = client.get(f"/api/team/{club_id}/member-archive/roster?operator_uid={outsider_uid}")
    assert denied_res.status_code == 403

    # 3. Member1 submits payment proof screenshot URL
    sub_res = client.post(
        f"/api/team/{club_id}/dues/submit",
        json={
            "user_id": m1_uid,
            "proof_image_url": "/uploads/dues_proof_sample.png",
            "payer_note": "微信扫码支付 张三 5678",
        },
    )
    assert sub_res.status_code == 200
    rec_id = sub_res.json()["record"]["id"]
    assert sub_res.json()["record"]["status"] == "pending_review"

    # 4. Captain verifies: first test reject flow, then re-submit and approve
    rej_res = client.post(
        f"/api/team/{club_id}/dues/{rec_id}/verify",
        json={"operator_uid": owner_uid, "action": "reject", "verify_note": "截图金额不清"},
    )
    assert rej_res.status_code == 200
    assert rej_res.json()["record"]["status"] == "rejected"

    sub2_res = client.post(
        f"/api/team/{club_id}/dues/submit",
        json={"user_id": m1_uid, "proof_image_url": "/uploads/dues_proof_clear.png", "payer_note": "重传清晰凭证"},
    )
    assert sub2_res.status_code == 200
    rec2_id = sub2_res.json()["record"]["id"]

    app_res = client.post(
        f"/api/team/{club_id}/dues/{rec2_id}/verify",
        json={"operator_uid": owner_uid, "action": "approve"},
    )
    assert app_res.status_code == 200
    assert app_res.json()["record"]["status"] == "paid"
    assert app_res.json()["record"]["valid_until"]

    # 5. Member2 is still unpaid -> test unpaid reminder
    rem_res = client.post(
        f"/api/team/{club_id}/dues/remind-unpaid",
        json={"operator_uid": owner_uid},
    )
    assert rem_res.status_code == 200
    assert rem_res.json()["reminded_count"] >= 1
    m2_notifs = LocalStore.get_user_notifications(m2_uid)
    assert any(n.get("type") == "club_dues_remind" for n in m2_notifs)

    # 6. Captain manually marks Member2 as paid (offline transfer/cash)
    mark_res = client.post(
        f"/api/team/{club_id}/dues/manual-mark",
        json={"operator_uid": owner_uid, "target_user_id": m2_uid, "amount_yuan": 299, "note": "线下现金"},
    )
    assert mark_res.status_code == 200
    assert mark_res.json()["record"]["status"] == "paid"

    # 7. Roster & CSV export check (decryption & masking)
    roster_res = client.get(f"/api/team/{club_id}/member-archive/roster?operator_uid={owner_uid}&status_filter=paid")
    assert roster_res.status_code == 200
    rdata = roster_res.json()
    assert rdata["summary"]["paid_count"] == 2
    assert rdata["summary"]["total_collected_yuan"] == 598.0
    m1_row = next(r for r in rdata["roster"] if r["user_id"] == m1_uid)
    assert m1_row["archive"]["phone"] == "13812345678"  # owner sees unmasked phone
    assert "*" in m1_row["archive"]["id_card"]  # non-self id_card stays masked in roster JSON

    csv_res = client.get(f"/api/team/{club_id}/member-archive/export?operator_uid={owner_uid}")
    assert csv_res.status_code == 200
    assert "张三" in csv_res.text
    assert "13812345678" in csv_res.text


def test_split_emergency_contact_select_sizes_custom_doc_and_fixed_end_ym():
    ts = int(time.time() * 1000)
    owner_uid = f"cad2_owner_{ts}"
    m1_uid = f"cad2_m1_{ts}"

    LocalStore.upsert_profile(owner_uid, {"display_name": "规范测试团长", "garmin_connected": 1})
    LocalStore.upsert_profile(m1_uid, {"display_name": "规范测试跑友", "garmin_connected": 1})

    club = LocalStore.create_club(owner_id=owner_uid, name=f"规范测试跑团_{ts}", city="上海")
    club_id = club["id"]
    LocalStore.join_club_by_id(m1_uid, club_id)

    # Default config must provide split emergency_contact_name/phone, select sizes, and standard doc with club name
    def_cfg = client.get(f"/api/team/{club_id}/member-archive/config")
    assert def_cfg.status_code == 200
    djson = def_cfg.json()
    field_map = {r["field"]: r for r in djson["field_rules"]}
    assert "emergency_contact_name" in field_map
    assert "emergency_contact_phone" in field_map
    assert "emergency_contact" not in field_map
    assert field_map["clothing_size"]["type"] == "select"
    assert "XL" in field_map["clothing_size"]["options"]
    assert field_map["shoe_size"]["type"] == "select"
    assert "42" in field_map["shoe_size"]["options"]
    assert f"规范测试跑团_{ts}" in djson["health_declaration_doc"]["content"]
    assert djson["health_declaration_doc"]["is_custom"] is False

    # Legacy rule normalization + custom doc edit + fixed_end_ym ("2028-02" leap year -> 2028-02-29)
    upd_res = client.put(
        f"/api/team/{club_id}/member-archive/config",
        json={
            "operator_uid": owner_uid,
            "field_rules": [
                {"field": "real_name", "label": "真实姓名", "mode": "required"},
                {"field": "emergency_contact", "label": "紧急联系人及电话", "mode": "required"},
                {"field": "clothing_size", "label": "队服尺码", "mode": "required"},
                {"field": "shoe_size", "label": "跑鞋尺码", "mode": "optional"},
                {"field": "health_declaration", "label": "健康安全承诺书", "mode": "required"},
            ],
            "dues_config": {
                "enabled": True,
                "title": "2028迎春周期会费",
                "amount_yuan": 199,
                "period_label": "至2028年2月底",
                "validity_mode": "fixed_end_ym",
                "valid_until_ym": "2028-02",
            },
            "health_declaration_doc": {
                "title": "定制健康安全承诺书",
                "content": "第一条 本团专属补充健康承诺条款。\n第二条 请务必量力而行。",
            },
        },
    )
    assert upd_res.status_code == 200
    ujson = upd_res.json()
    u_fields = {r["field"]: r for r in ujson["field_rules"]}
    assert u_fields["emergency_contact_name"]["mode"] == "required"
    assert u_fields["emergency_contact_phone"]["mode"] == "required"
    assert u_fields["clothing_size"]["type"] == "select"
    assert u_fields["shoe_size"]["type"] == "select"
    assert ujson["dues_config"]["validity_mode"] == "fixed_end_ym"
    assert ujson["dues_config"]["valid_until_preview"] == "2028-02-29"
    assert ujson["health_declaration_doc"]["is_custom"] is True
    assert "专属补充" in ujson["health_declaration_doc"]["content"]

    # Member submits separated emergency contact + structured sizes + signs document
    sub_prof = client.post(
        f"/api/team/{club_id}/member-archive/my-profile",
        json={
            "user_id": m1_uid,
            "real_name": "李明",
            "emergency_contact_name": "张敏",
            "emergency_contact_phone": "13900139000",
            "clothing_size": "XL",
            "shoe_size": "43",
            "health_declaration": True,
        },
    )
    assert sub_prof.status_code == 200
    p_data = sub_prof.json()["profile"]
    assert p_data["emergency_contact_name"] == "张敏"
    assert p_data["emergency_contact_phone"] == "13900139000"
    assert p_data["health_declaration_signed_at"]

    # Manual mark paid under fixed_end_ym -> valid_until must equal 2028-02-29
    mark_res = client.post(
        f"/api/team/{club_id}/dues/manual-mark",
        json={"operator_uid": owner_uid, "target_user_id": m1_uid},
    )
    assert mark_res.status_code == 200
    assert mark_res.json()["record"]["valid_until"] == "2028-02-29"

    # CSV contains split columns and signed timestamp
    csv_res = client.get(f"/api/team/{club_id}/member-archive/export?operator_uid={owner_uid}")
    assert csv_res.status_code == 200
    assert "紧急联系人姓名,紧急联系人电话" in csv_res.text
    assert "张敏,13900139000" in csv_res.text
