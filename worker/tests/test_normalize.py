import unicodedata
import pytest
from app.pipeline.normalize import normalize

def test_nfc_normalization():
    # Kraken emits NFD; NFC is required for PDF search
    nfd = unicodedata.normalize('NFD', 'café')
    assert not unicodedata.is_normalized('NFC', nfd)
    result = normalize(nfd)
    assert result == 'café'
    assert unicodedata.is_normalized('NFC', result)

def test_long_s_replaced():
    assert normalize('ſervice') == 'service'

def test_long_s_mid_word():
    assert normalize('Serviſe') == 'Servise'

def test_replacement_map():
    result = normalize('Accot', replacement_map={'Accot': 'Account'})
    assert result == 'Account'

def test_replacement_map_not_applied_when_none():
    assert normalize('Accot') == 'Accot'

def test_plain_text_unchanged():
    assert normalize('hello world') == 'hello world'

def test_nfc_then_long_s():
    # NFD 'ſ' should survive NFC and then be replaced
    nfd_long_s = unicodedata.normalize('NFD', 'ſervice')
    assert normalize(nfd_long_s) == 'service'
