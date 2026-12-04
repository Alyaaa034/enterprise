
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import DESCENDING, ReturnDocument

from app.database import reviews_collection


def _format_timestamp(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def _serialize_review(review):
    """Mengubah dokumen MongoDB menjadi dictionary yang siap dikirim."""
    if review is None:
        return None

    return {
        "id": str(review["_id"]),
        "product_id": review["product_id"],
        "user_id": review["user_id"],
        "rating": review["rating"],
        "comment": review.get("comment"),
        "created_at": _format_timestamp(review.get("created_at")),
        "updated_at": _format_timestamp(review.get("updated_at")),
    }


def create_review(data):
    now = datetime.now(timezone.utc)

    document = {
        "product_id": data["product_id"],
        "user_id": data["user_id"],
        "rating": data["rating"],
        "comment": data.get("comment"),
        "created_at": now,
        "updated_at": now,
    }

    result = reviews_collection.insert_one(document)
    document["_id"] = result.inserted_id

    return _serialize_review(document)


def get_review_by_user_and_product(user_id, product_id):
    review = reviews_collection.find_one(
        {"user_id": user_id, "product_id": product_id}
    )
    return _serialize_review(review)


def get_review_by_id(review_id):
    if not ObjectId.is_valid(review_id):
        return None

    review = reviews_collection.find_one({"_id": ObjectId(review_id)})
    return _serialize_review(review)


def rating_summary(product_id):
    pipeline = [
        {"$match": {"product_id": product_id}},
        {"$group": {"_id": None, "average": {"$avg": "$rating"}, "total": {"$sum": 1}}},
    ]
    result = list(reviews_collection.aggregate(pipeline))
    if not result or not result[0]["total"]:
        return {"average_rating": 0.0, "total_reviews": 0}

    return {
        "average_rating": round(float(result[0]["average"]), 2),
        "total_reviews": int(result[0]["total"]),
    }


def get_reviews_by_product(product_id):
    cursor = reviews_collection.find({"product_id": product_id}).sort(
        [("created_at", DESCENDING), ("_id", DESCENDING)]
    )
    reviews = [_serialize_review(review) for review in cursor]

    return {
        "product_id": product_id,
        "summary": rating_summary(product_id),
        "reviews": reviews,
    }


def update_review(review_id, data):
    if not ObjectId.is_valid(review_id):
        return None

    updates = {
        key: data[key]
        for key in ("rating", "comment")
        if key in data
    }

    if not updates:
        return get_review_by_id(review_id)

    updates["updated_at"] = datetime.now(timezone.utc)

    updated = reviews_collection.find_one_and_update(
        {"_id": ObjectId(review_id)},
        {"$set": updates},
        return_document=ReturnDocument.AFTER,
    )

    return _serialize_review(updated)


def delete_review(review_id):
    if not ObjectId.is_valid(review_id):
        return False

    result = reviews_collection.delete_one({"_id": ObjectId(review_id)})
    return result.deleted_count > 0
