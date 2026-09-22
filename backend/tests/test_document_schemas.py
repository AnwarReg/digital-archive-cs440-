import pytest
from pydantic import ValidationError

from app.schemas.document import DocumentCreate


def test_valid_document():
    doc = DocumentCreate(reference="MS-1", year_from=1850, year_to=1860)
    assert doc.year_to == 1860


def test_year_to_before_year_from_is_rejected():
    with pytest.raises(ValidationError, match="year_to must be"):
        DocumentCreate(reference="MS-1", year_from=1860, year_to=1850)


def test_same_year_is_accepted():
    DocumentCreate(reference="MS-1", year_from=1850, year_to=1850)


def test_only_year_from_is_accepted():
    doc = DocumentCreate(reference="MS-1", year_from=1850)
    assert doc.year_to is None


def test_empty_document_is_rejected():
    with pytest.raises(ValidationError, match="reference or a description"):
        DocumentCreate()


def test_description_alone_is_enough():
    DocumentCreate(description="Letter about a land sale")


def test_whitespace_is_stripped():
    doc = DocumentCreate(reference="MS-1", author="  Smith ")
    assert doc.author == "Smith"


def test_blank_strings_count_as_missing():
    doc = DocumentCreate(reference="MS-1", author="   ")
    assert doc.author is None
    with pytest.raises(ValidationError, match="reference or a description"):
        DocumentCreate(reference="   ", description="")
