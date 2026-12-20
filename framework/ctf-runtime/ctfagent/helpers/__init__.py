"""辅助Agent子包"""
from .base import BaseHelper
from .image_qr import ImageQrHelper
from .layered_decode import LayeredDecodeHelper
from .recursive_decode import RecursiveDecodeHelper
from .pcap_http import PcapHttpHelper
from .external_artifact import ExternalArtifactHelper


def get_helper(name: str):
    return {
        'ImageQrHelper': ImageQrHelper,
        'LayeredDecodeHelper': LayeredDecodeHelper,
        'RecursiveDecodeHelper': RecursiveDecodeHelper,
        'PcapHttpHelper': PcapHttpHelper,
        'ExternalArtifactHelper': ExternalArtifactHelper,
    }.get(name)

__all__ = ['BaseHelper', 'ImageQrHelper', 'LayeredDecodeHelper', 'RecursiveDecodeHelper', 'PcapHttpHelper', 'ExternalArtifactHelper', 'get_helper']
