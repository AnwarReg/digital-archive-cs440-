"""Archive service boundary. Implement data access here when each feature is ready."""


class ArchiveNotImplementedError(Exception):
    pass


def list_documents(page: int, page_size: int):
    raise ArchiveNotImplementedError


def search_pages(params):
    raise ArchiveNotImplementedError


def get_filters():
    raise ArchiveNotImplementedError


def get_page(page_id: str):
    raise ArchiveNotImplementedError


def get_image(page_id: str, variant: str):
    # Only browser derivatives and thumbnails; never original archival files.
    raise ArchiveNotImplementedError
